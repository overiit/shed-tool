import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("runner-check", async (p, open, origin) =>
  withServer(origin, async (config) => {
    const call = async (action = "", data, key = config.key) => {
      const response = await fetch(
        new URL(config.url).origin +
          "/v1/runners" +
          (action ? "/" + action : ""),
        {
          headers: {
            Authorization: "Bearer " + key,
            "X-Shed-Version": "0.2.0",
            "X-Shed-Protocol": "1",
            "Content-Type": "application/json",
          },
          ...(data ? { method: "POST", body: JSON.stringify(data) } : {}),
        },
      );
      assert.equal(
        response.status < 300,
        true,
        "Runner " + action + " returned " + response.status,
      );
      return response.json();
    };
    const dir = mkdtempSync(join(tmpdir(), "shed-probe-"));
    const repo = join(dir, "checkout");
    const marker = join(dir, "unexpected-run.txt");
    let child, closed;
    try {
      execFileSync("git", ["init", "--quiet", repo], { windowsHide: true });
      const { code } = await call("pair", {});
      child = spawn(
        "bun",
        [
          "sync/runner.ts",
          "--pair-env",
          "--server",
          config.url,
          "--repo",
          repo,
          "--state-dir",
          join(dir, "state"),
          "--name",
          "Kitchen builds",
          "--worker",
          process.execPath,
          "--allow",
          "actions",
          "--action",
          "Package game=godot --headless --private PRIVATE_VALUE",
          "--action",
          "Check scripts=bun -e \"require('node:fs').writeFileSync(process.env.TEST_MARKER, 'unexpected')\"",
          "--action",
          "Export ZIP=./private-project-script",
          "--action",
          "Build for Apple=xcodebuild -project hidden-project",
          "--output",
          "Package game=dist/game",
        ],
        {
          windowsHide: true,
          stdio: "ignore",
          env: {
            ...Object.fromEntries(
              Object.entries(process.env).filter(([k]) => !/^SHED_/i.test(k)),
            ),
            SHED_PAIR_CODE: code,
            TEST_MARKER: marker,
          },
        },
      );
      closed = once(child, "close");
      const until = async (predicate) => {
        for (let i = 0; i < 80; i++) {
          assert.equal(child.exitCode, null, "Source runner stopped too early");
          const [device] = await call();
          if (device && predicate(device)) return device;
          await delay(120);
        }
        throw Error("Runner state did not update");
      };
      const pending = await until((d) => !d.approved);
      assert(!pending.check);
      await call("approve", { id: pending.id });
      const device = await until((d) => d.check);
      assert.equal(device.check.checkout, true);
      assert.equal(device.check.git, true);
      assert.equal(device.check.tools[0].name, "godot");
      assert.equal(device.check.tools[1].name, "bun");
      assert.equal(device.check.tools[2], null);
      const report = JSON.stringify(device);
      for (const secret of [
        "PRIVATE_VALUE",
        "private-project-script",
        "TEST_MARKER",
        dir,
        repo,
      ])
        assert(!report.includes(secret));
      const sent = [];
      p.on("request", (r) => {
        if (r.url().includes("/submit")) sent.push("job");
      });
      await p.setViewportSize({ width: 980, height: 940 });
      await p.clock.install();
      await p.evaluate((c) => window.setup(c), config);
      const review = p.getByRole("dialog", { name: "Review runner command" });
      const action = async (name) => {
        await p
          .locator(".runnerActions")
          .getByText(name, { exact: true })
          .click();
        await review.waitFor();
        const details = review.locator(".runnerCheck");
        await details.waitFor();
        if (!(await details.evaluate((e) => e.open)))
          await details.locator("summary").click();
        await review.getByText(/without running the command/).waitFor();
        await p.evaluate(() => document.fonts.ready);
        return details;
      };
      const first = await action("Package game");
      assert.match(await first.innerText(), /godot/);
      await review.screenshot({ path: ".context/screens/runner-check.png" });
      const cancel = () =>
        review.getByRole("button", { name: "Cancel" }).click();
      await cancel();
      const next = await action("Check scripts");
      assert.match(await next.innerText(), /bun/);
      await review.screenshot({ path: ".context/screens/runner-tool.png" });
      await cancel();
      const apple = await action("Build for Apple");
      assert.match(await apple.innerText(), /xcodebuild/);
      if (!device.check.tools[3].found) {
        assert.match(await apple.innerText(), /Check the runner setup/);
        await review.screenshot({
          path: ".context/screens/runner-warning.png",
        });
      }
      await cancel();
      await p.setViewportSize({ width: 395, height: 760 });
      const unknown = await action("Export ZIP");
      assert.match(await unknown.innerText(), /Custom command/);
      assert(
        await review
          .locator(".dialogbody")
          .evaluate((el) => el.clientWidth >= el.scrollWidth),
      );
      await cancel();
      const held = await action("Build for Apple");
      assert.doesNotMatch(await held.innerText(), /Earlier check/);
      await p.clock.fastForward(22000);
      await held.getByText(/Earlier check/).waitFor();
      assert.match(await held.innerText(), /xcodebuild/);
      await cancel();
      assert.equal(sent.length, 0);
      assert(!existsSync(marker));
      await call("revoke", { id: pending.id });
      assert.equal((await call()).length, 0);
      console.log(
        "Source runner setup, private commands, approved checks and cancelled review passed",
      );
    } finally {
      if (child && child.exitCode === null) child.kill();
      if (closed) await closed;
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }),
);
