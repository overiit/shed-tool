import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { unzipSync } from "fflate";
import {
  desktop,
  gitEnv,
  gitFor,
  hostProject,
  linuxTest,
  stopHost,
  wait,
} from "./linux-harness.mjs";

const build = `const fs = require("node:fs");
const seats = fs.readFileSync("capacity.txt", "utf8").trim();
const menu = fs.readFileSync("menu.txt", "utf8").trim();
if (fs.existsSync("local-only.txt")) throw Error("Ignored file received");
const summary = menu + " for " + seats;
console.log("Packing " + summary);
fs.mkdirSync("release");
fs.writeFileSync("release/dinner.txt", summary);
fs.writeFileSync("receipt.txt", summary);
`;

const host = "http://127.0.0.1:4320";
const action = "Export dinner";
const binary = (name) => resolve("src-tauri/target/debug", name);
async function api(key, path, data) {
  const response = await fetch(host + path, {
    method: data ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + key,
      "content-type": "application/json",
    },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(data),
  });
  assert(response.ok);
  return response;
}
function startRunner(home, repo, path, ticket, ownerKey) {
  const child = spawn(
    binary("shed-runner"),
    [
      "--server",
      host + path,
      "--repo",
      repo,
      "--worker",
      binary("shed-agent"),
      "--state-dir",
      join(home, "devices"),
      "--name",
      "Kitchen Linux",
      "--allow",
      "actions",
      "--action",
      action + "=node build.cjs",
      "--output",
      action + "=release",
      "--once",
      "--timeout",
      "60",
      "--pair-stdin",
    ],
    { cwd: home, env: { ...gitEnv(home), TMPDIR: home } },
  );
  let id,
    ready = false,
    leaked = false;
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  for (const input of [child.stdout, child.stderr]) {
    createInterface({ input }).on("line", (line) => {
      if (
        line.includes(ticket.code) ||
        line.includes(ownerKey) ||
        line.includes("device_")
      )
        leaked = true;
      const match = line.match(/^Approve Kitchen Linux \(([0-9a-f-]{36})\)/);
      if (match) id = match[1];
      if (line.startsWith("Ready for work")) ready = true;
    });
  }
  child.stdin.end(ticket.code + "\n");
  return {
    async pending() {
      await wait("runner registration", () => !!id || child.exitCode !== null);
      assert(id && id === ticket.deviceId && !ready && !leaked);
      return id;
    },
    async ready() {
      await wait("runner ready", () => ready || child.exitCode !== null);
      assert(ready && !leaked);
    },
    async finished() {
      await wait("runner checkout cleanup", () => child.exitCode !== null);
      assert.equal(await closed, 0);
      assert(!leaked);
    },
    async stop() {
      if (child.pid && child.exitCode === null && !child.signalCode) {
        child.kill();
        await Promise.race([closed, delay(5000, undefined, { ref: false })]);
        if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
      }
      await closed;
    },
  };
}

await linuxTest(async (home) => {
  const repo = join(home, "Dinner service"),
    runnerHome = join(home, "runner"),
    clone = join(runnerHome, "Kitchen checkout");
  mkdirSync(repo);
  mkdirSync(runnerHome);
  const git = gitFor(home, repo);
  const other = gitFor(runnerHome, clone);
  git("init", "-b", "main");
  git("config", "user.name", "Kitchen");
  git("config", "user.email", "kitchen@example.test");
  writeFileSync(join(repo, "build.cjs"), build);
  writeFileSync(join(repo, ".gitignore"), "/release/\n/local-only.txt\n");
  writeFileSync(join(repo, "capacity.txt"), "4\n");
  git("add", ".");
  git("commit", "-m", "Set up dinner");
  const head = git("rev-parse", "HEAD").trim();
  git("clone", "--no-local", repo, clone);
  other("remote", "remove", "origin");
  writeFileSync(join(repo, "capacity.txt"), "6\n");
  git("add", "capacity.txt");
  writeFileSync(join(repo, "capacity.txt"), "8\n");
  writeFileSync(join(repo, "menu.txt"), "Pasta\n");
  writeFileSync(join(repo, "local-only.txt"), "Not included\n");
  const owner = await desktop(home, repo);
  const { button, execute, visible, snap, approve } = owner;
  const ownerKey = await hostProject(owner, home, "runner-host");
  const projects = await (await api(ownerKey, "/v1/projects")).json();
  const project = projects.find((p) => p.name === "Dinner service");
  assert(project && /^\/p\/[a-zA-Z0-9_-]+$/.test(project.path));
  const base = project.path + "/v1/runners";
  const call = async (path, data) =>
    (await api(ownerKey, base + path, data)).json();
  const ticket = await call("/pair", { scope: "actions" });
  assert(
    ticket.project === project.id &&
      /^pair_[a-zA-Z0-9_-]{43}$/.test(ticket.code),
  );
  const runner = startRunner(runnerHome, clone, project.path, ticket, ownerKey);
  const capture = async (name) => {
    const text = await execute(() => document.body.innerText);
    assert(
      !text.includes(ownerKey) &&
        !text.includes(ticket.code) &&
        !/(?:pair|device)_[A-Za-z0-9_-]{43}/.test(text),
    );
    await snap(name);
  };
  try {
    const id = await runner.pending();
    await button("Settings");
    await button("Runners", ".settingsSplit nav");
    await wait("device approval", () =>
      execute(() => {
        const summary = document.querySelector(".runnerCard details summary");
        if (summary?.innerText.trim() !== "Approve device") return false;
        summary.click();
        return true;
      }),
    );
    await visible(".runnerIdentity code");
    await wait("device identity", () =>
      execute((expected) => {
        const card = document
          .querySelector(".runnerIdentity")
          ?.closest(".runnerCard");
        const checkbox = card?.querySelector('input[type="checkbox"]');
        const approve = card?.querySelector("details button.primary");
        if (
          !checkbox ||
          checkbox.disabled ||
          checkbox.checked ||
          !approve?.disabled ||
          card.querySelector(".runnerIdentity code").innerText !== expected
        )
          return false;
        checkbox.click();
        return true;
      }, id),
    );
    await button("Approve", ".runnerCard details");
    await runner.ready();
    const [device] = await call("");
    assert(
      device.id === id &&
        device.approved &&
        device.scope === "actions" &&
        !device.access,
    );
    await button("Run once and return a private ZIP", ".runnerActions");
    await visible(".runnerReview");
    assert(
      await execute(
        (head, id) => {
          const panel = document.querySelector(".runnerReview");
          const paths = [...panel.querySelectorAll("li bdi")]
            .map((el) => el.innerText)
            .sort();
          return (
            panel.innerText.includes(id) &&
            panel.innerText.includes(head) &&
            paths.join(",") === "capacity.txt,menu.txt"
          );
        },
        head,
        id,
      ),
    );
    await wait("runner tool report", () =>
      execute(() => {
        const report = document.querySelector(
          '.runnerReview details.runnerCheck[data-fresh="true"]',
        );
        return (
          report?.textContent.includes("node on PATH") &&
          report.textContent.includes("Git on PATH")
        );
      }),
    );
    await capture("runner-review");
    await approve(
      'dialog[open][aria-label="Review runner command"]',
      "Run once",
    );
    await wait(
      "build result",
      () =>
        execute(
          () =>
            document.querySelector(".runnerProgress [role=status]")
              ?.innerText === "Build ready",
        ),
      60000,
    );
    await button("View build", ".runnerProgress");
    await wait("private download", () =>
      execute(() =>
        document
          .querySelector(".runnerProgress")
          ?.innerText.includes("Save ZIP as..."),
      ),
    );
    assert(
      await execute(() => {
        const elapsed = document.querySelector(
          '.runnerProgress [title="Total time including setup and transfer"]',
        );
        return (
          !!elapsed &&
          /^(Under 1s|[1-9]\d*s|[1-9]\d*m \d+s)$/.test(elapsed.innerText) &&
          !document.body.innerText.includes("Export dinner finished in ")
        );
      }),
    );
    await capture("runner-ready");
    await wait("runner log", () =>
      execute(() => {
        const summary = document.querySelector(".activity summary");
        if (!summary?.innerText.includes("Runner log")) return false;
        summary.click();
        return true;
      }),
    );
    await wait("saved changes in build log", () =>
      execute(() =>
        [...document.querySelectorAll(".toolRow summary")].some((row) =>
          row.innerText.includes("Packing Pasta for 8"),
        ),
      ),
    );
    await runner.finished();
    const builds = await call("/builds");
    assert.equal(builds.length, 1);
    const download = await api(ownerKey, base + "/download", {
      id: builds[0].id,
    });
    const archive = unzipSync(new Uint8Array(await download.arrayBuffer()));
    assert.deepEqual(Object.keys(archive), ["dinner.txt"]);
    assert.equal(Buffer.from(archive["dinner.txt"]).toString(), "Pasta for 8");
    assert.equal(
      readFileSync(join(repo, "receipt.txt"), "utf8"),
      "Pasta for 8",
    );
    assert.equal(readFileSync(join(repo, "capacity.txt"), "utf8"), "8\n");
    assert.equal(git("show", ":capacity.txt"), "6\n");
    assert.equal(git("rev-parse", "HEAD").trim(), head);
    assert(!existsSync(join(repo, "release")));
    assert.equal(other("status", "--porcelain"), "");
    assert.equal(
      other("worktree", "list", "--porcelain").match(/^worktree /gm).length,
      1,
    );
  } finally {
    await runner.stop();
  }
  await stopHost(owner);
  console.log(
    "Approved runner, reviewed uncommitted changes, checked log, ZIP, patch and checkout cleanup",
  );
});
