import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
await browserFixture("runner-pairing", async (p, _, origin) => {
  await withServer(origin, async (config) => {
    let clipboard = "";
    await p.exposeFunction("saveText", (text) => {
      clipboard = text;
    });
    await p.evaluate((c) => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: window.saveText },
      });
      window.connect(c);
    }, config);
    const button = (name) => p.getByRole("button", { name, exact: true });
    const shot = async (label) => {
      await p.evaluate(() => document.fonts.ready);
      assert(
        await p
          .locator(".dialogbody")
          .evaluate((el) => el.scrollWidth === el.clientWidth),
      );
      if (process.env.SHED_SCREENSHOTS)
        await p
          .locator("dialog")
          .first()
          .screenshot({
            path: join(
              process.env.SHED_SCREENSHOTS,
              "runner-pair-" + label + ".png",
            ),
          });
    };
    await button("Set up another device").click();
    await button("Copy template").click();
    await p.getByText("Command copied.").waitFor();
    assert.equal(
      clipboard,
      'shed-runner --server "https://YOUR-DOMAIN/" --repo . --allow actions --action "Check=git status --short" --pair-stdin',
    );
    await p.getByText("Command not found?").click();
    await p.getByText("Windows PowerShell").waitFor();
    await p.getByText("macOS or Linux").waitFor();
    await p.getByText("Command not found?").click();
    await button("Create pairing code").click();
    await button("Copy code").waitFor();
    await button("This computer").click();
    await p.getByLabel("New device can run").selectOption("agents");
    await button("Another device").click();
    assert(
      (await p.locator(".runnerGuide > code").innerText()).includes(
        "--allow actions",
      ),
    );
    await shot("waiting");
    await button("Copy code").click();
    await p.getByText("Pairing code copied.").waitFor();
    assert(/^pair_[A-Za-z0-9_-]{43}$/.test(clipboard));
    const root = mkdtempSync(join(tmpdir(), "shed-peer-"));
    const repo = join(root, "repo");
    try {
      mkdirSync(repo);
      const env = {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([k]) => !/^(SHED_|GIT_)/i.test(k),
          ),
        ),
        HOME: root,
        GIT_CONFIG_GLOBAL: join(root, "global"),
        GIT_CONFIG_NOSYSTEM: "1",
      };
      execFileSync("git", ["init", "-b", "main"], {
        env,
        cwd: repo,
        stdio: "ignore",
      });
      const child = spawn(
        "bun",
        [
          "sync/runner.ts",
          "--server",
          config.url,
          "--repo",
          repo,
          "--allow",
          "actions",
          "--action",
          "Check=git status --short",
          "--name",
          "Studio workstation",
          "--pair-stdin",
          "--state-dir",
          join(root, "private"),
          "--worker",
          process.execPath,
        ],
        { env, windowsHide: true },
      );
      const done = once(child, "close");
      let output = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (b) => {
          output += b;
        });
      try {
        child.stdin.end(clipboard + "\n");
        await button("Review device").waitFor();
        assert.equal(await button("Copy code").count(), 0);
        assert(!output.includes("Ready for work"));
        assert(!output.includes(clipboard) && !output.includes(config.key));
        for (
          let i = 0;
          i < 50 && !output.includes("Approve Studio workstation (");
          i++
        )
          await delay(100);
        const id = output.match(
          /Approve Studio workstation \(([0-9a-f-]{36})\)/,
        )?.[1];
        assert(id);
        await shot("found");
        await button("Review device").click();
        await p.locator(".runnerIdentity").getByText(id).waitFor();
        assert(await button("Approve").isDisabled());
        assert(!(await p.locator("body").innerText()).includes(clipboard));
        await shot("review");
        await p.setViewportSize({ width: 380, height: 680 });
        await shot("narrow");
        await p.getByLabel("The ID matches the runner terminal").check();
        await button("Approve").click();
        await p.getByText("Device approved").waitFor();
        for (let i = 0; i < 50 && !output.includes("Ready for work"); i++)
          await delay(100);
        assert(
          output.includes("Ready for work") && !output.includes("Preparing "),
        );
        await p.setViewportSize({ width: 960, height: 820 });
        await shot("ready");
        await p.evaluate(() => window.markBusy());
        const check = p.locator(".runnerActions button");
        await p.getByText(/Wait for the current job/).waitFor();
        assert(await check.isDisabled());
        assert(
          await check.evaluate((el) =>
            document
              .getElementById(el.getAttribute("aria-describedby"))
              ?.innerText.includes("Wait for the current job"),
          ),
        );
        console.log(
          "Paired builds-only runner via hidden input and verified ID without running work",
        );
      } finally {
        if (child.exitCode === null) child.kill();
        await done;
      }
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});
