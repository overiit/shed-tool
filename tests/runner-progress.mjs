import { desktop } from "./harness.mjs";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { join, resolve } from "node:path";
import { writeFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";

async function stop(proc) {
  if (!proc || proc.exitCode !== null) return;
  const closed = once(proc, "exit");
  proc.kill();
  await closed;
}
await desktop(
  "runner-progress",
  async ({ p, label, title, btn, tmp, git, repo, restart }) => {
    const key = randomUUID();
    const windows = process.platform === "win32";
    const binary = (path) => resolve(windows ? path + ".exe" : path);
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([k]) => !/^(SHED_|GIT_|ANTHROPIC_|OPENAI_|CODEX_|CLAUDE_)/i.test(k),
        ),
      ),
      HOME: tmp,
      TEMP: tmp,
      TMP: tmp,
      GIT_CONFIG_GLOBAL: windows ? "NUL" : "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    };
    writeFileSync(join(repo, ".gitignore"), "/release/\n");
    writeFileSync(
      join(repo, "build.mjs"),
      `import {copyFileSync,mkdirSync} from "node:fs";
import {setTimeout} from "node:timers/promises";
const mode=process.argv[2];
if(mode==="check")await setTimeout(15000);
else if(mode==="empty")copyFileSync("card-asd.gd","proof.txt");
else {
  await setTimeout(5000);
  mkdirSync("release");
  copyFileSync("card-asd.gd","release/card-asd.gd");
}
`,
    );
    git("add", ".gitignore", "build.mjs");
    git("commit", "-m", "Ignore exports");
    const remote = join(tmp, "paired");
    execFileSync("git", ["clone", "--no-local", repo, remote], {
      cwd: tmp,
      windowsHide: true,
      env,
    });
    const server = spawn(binary("out/shed-sync"), [], {
      cwd: tmp,
      windowsHide: true,
      env: {
        ...env,
        SHED_OWNER_KEY: key,
        SHED_DATA: join(tmp, "server"),
        SHED_PORT: "0",
      },
    });
    let runner;
    try {
      const [line] = await once(server.stdout, "data");
      const url = line.toString().trim().split(" at ")[1];
      await title("Server projects");
      await label("Server address").fill(url);
      await btn("API key");
      await label("API key").fill(key);
      await label("Nickname").fill("Ali");
      await btn("Connect server");
      await btn("Share with server");
      await btn("Share project");
      await p.locator("dialog[open]").waitFor({ state: "hidden" });
      const headers = { authorization: "Bearer " + key };
      const list = await fetch(new URL("v1/projects", url), { headers }).then(
        (r) => r.json(),
      );
      const row = list.find((r) => r.name === "Demo kitchen");
      const base = new URL(row.path + "/v1/runners", url);
      async function call(path = "", body) {
        const response = await fetch(base.href + path, {
          headers,
          method: body ? "POST" : "GET",
          body: JSON.stringify(body),
        });
        assert(response.ok, "Runner API failed for " + path);
        return response.json();
      }
      const ticket = await call("/pair", {});
      const command = "node build.mjs";
      runner = spawn(
        binary("out/shed-runner"),
        [
          "--server",
          new URL(row.path, url).href.replace(/\/$/, ""),
          "--repo",
          remote,
          "--worker",
          resolve(
            process.env.SHED_WORKER ||
              binary("src-tauri/target/debug/shed-agent"),
          ),
          "--name",
          "Kitchen PC",
          "--state-dir",
          join(tmp, "devices"),
          "--allow",
          "actions",
          "--action",
          "Export game=" + command,
          "--output",
          "Export game=release",
          "--action",
          "Check gameplay=" + command + " check",
          "--action",
          "Empty export=" + command + " empty",
          "--output",
          "Empty export=release",
          "--pair-stdin",
        ],
        { cwd: tmp, windowsHide: true, env },
      );
      runner.stdin.end(ticket.code + "\n");
      let device;
      for (let i = 0; i < 80 && !device; i++) {
        await delay(100);
        assert.equal(runner.exitCode, null, "Runner quit during pairing");
        device = (await call())[0];
      }
      assert(device);
      await call("/approve", { id: device.id });
      const shot = async (name, node) =>
        node.screenshot({
          path: ".context/screens/runner-progress-" + name + ".png",
        });
      const jobs = p.locator(".runnerProgress");
      const latest = jobs.last();
      let interrupted = false,
        stale = false,
        submissions = 0;
      p.on("request", (r) => {
        if (r.method() === "POST" && r.url().endsWith("/runners/submit"))
          submissions++;
      });
      await p.route("**/v1/runners/status", async (r) => {
        if (stale && r.request().method() === "POST") {
          const response = await r.fetch();
          return r.fulfill({
            response,
            json: { ...(await response.json()), heartbeatMs: 15000 },
          });
        }
        return interrupted && r.request().method() === "POST"
          ? r.fulfill({
              status: 503,
              headers: { "access-control-allow-origin": "*" },
              json: { error: "Offline" },
            })
          : r.continue();
      });
      async function choose(name, filter, editAfterReview = false) {
        await title("Execution device");
        await label("Runner capability").selectOption(filter);
        await label("Runner platform").selectOption({
          label:
            (windows
              ? "Windows"
              : process.platform === "darwin"
                ? "macOS"
                : "Linux") +
            " / " +
            process.arch,
        });
        if (name === "Export game") {
          assert.equal(
            await p
              .locator(".runnerPanel")
              .getByText("Check gameplay", { exact: true })
              .count(),
            0,
          );
          await shot("devices", p.locator(".runnerPanel"));
        }
        await p
          .locator(".runnerPanel")
          .getByText(name, { exact: true })
          .first()
          .click();
        await p
          .getByRole("dialog", { name: "Review runner command" })
          .waitFor();
        if (editAfterReview)
          writeFileSync(join(repo, "card-asd.gd"), "var speed = 20\n");
        else
          await p
            .locator(".runnerReview")
            .getByText("card-asd.gd", { exact: true })
            .waitFor();
        await btn("Run once");
      }
      await choose("Export game", "zip", true);
      await p
        .getByText(/No workspace files were sent/)
        .first()
        .waitFor({ timeout: 30000 });
      assert.equal(submissions, 0);
      await choose("Export game", "zip");
      await latest.getByText("Running command").waitFor({ timeout: 45000 });
      await latest.getByText("Heartbeat just now").waitFor();
      await shot("running", latest);
      interrupted = true;
      await latest.getByText("Waiting for server").waitFor();
      await shot("offline", latest);
      interrupted = false;
      await latest.getByText("Build ready").waitFor({ timeout: 30000 });
      await p.route("**/v1/runners/builds?job=*", (r) =>
        r.request().method() === "GET"
          ? r.fulfill({
              status: 503,
              headers: { "access-control-allow-origin": "*" },
              json: { error: "Offline" },
            })
          : r.continue(),
      );
      await btn("View build");
      await latest.getByRole("button", { name: "Retry" }).waitFor();
      await p.unroute("**/v1/runners/builds?job=*");
      await latest.getByRole("button", { name: "Retry" }).click();
      await latest.getByRole("button", { name: "Save ZIP as..." }).waitFor();
      await shot("ready", latest);
      assert.equal(submissions, 1);
      const builds = await call("/builds");
      assert.equal(builds.length, 1);
      const download = await fetch(base.href + "/download", {
        headers,
        method: "POST",
        body: JSON.stringify({ id: builds[0].id }),
      });
      assert(download.ok);
      const zip = unzipSync(new Uint8Array(await download.arrayBuffer()));
      assert.equal(
        Buffer.from(zip["card-asd.gd"]).toString().trim(),
        "var speed = 20",
      );
      await btn("Hide build");
      await choose("Check gameplay", "check");
      await latest.getByText("Running command").waitFor({ timeout: 30000 });
      stale = true;
      await latest.getByText("Waiting for runner").waitFor();
      await shot("stale", latest);
      stale = false;
      await latest.getByRole("button", { name: "Cancel job" }).click();
      await btn("Continue");
      await latest.getByText("Cancelled", { exact: true }).waitFor();
      await shot("cancelled", latest);
      await choose("Empty export", "zip");
      await latest.getByText("Action failed").waitFor({ timeout: 30000 });
      await p
        .getByText(/Build ZIP unavailable/)
        .first()
        .waitFor();
      await shot("missing", latest.locator(".."));
      assert(!existsSync(join(repo, "proof.txt")));
      await p
        .getByText(/Attached the proposed changes as a patch/)
        .first()
        .waitFor();
      assert.equal(submissions, 3);
      assert.equal((await call("/builds")).length, 1);
      await choose("Export game", "zip");
      await latest.getByText("Running command").waitFor({ timeout: 30000 });
      assert.equal(submissions, 4);
      p = await restart();
      p.on("request", (r) => {
        if (r.method() === "POST" && r.url().endsWith("/runners/submit"))
          submissions++;
      });
      const resumed = p.locator(".runnerProgress").last();
      await resumed.getByText("Outcome unknown").waitFor({ timeout: 15000 });
      await p.getByRole("button", { name: "Retrieve runner result" }).waitFor();
      await shot("restart", resumed.locator(".."));
      for (let i = 0; i < 100 && (await call("/builds")).length < 2; i++)
        await delay(200);
      assert.equal((await call("/builds")).length, 2);
      await btn("Retrieve runner result");
      await resumed.getByText("Build ready").waitFor({ timeout: 15000 });
      assert.equal(submissions, 4);
      assert.equal(
        git("worktree", "list", "--porcelain").match(/^worktree /gm).length,
        1,
      );
      console.log(
        "Runner build, reconnect, private ZIP retry, cancellation, missing output and desktop restart passed.",
      );
    } finally {
      await stop(runner);
      await stop(server);
    }
  },
);
