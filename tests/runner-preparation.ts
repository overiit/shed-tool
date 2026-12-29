import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { startSync } from "../sync/server";
import { runnerCall, type Device } from "../sync/runner-api";

const root = mkdtempSync(join(tmpdir(), "shed-prepare-"));
const repo = join(root, "checkout");
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(SHED_|GIT_)/i.test(k)),
  ),
  HOME: root,
  GIT_CONFIG_GLOBAL: join(root, "global"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  TEMP: root,
  TMP: root,
  TMPDIR: root,
};
const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: repo,
    env,
    encoding: "utf8",
    stdio: "pipe",
    windowsHide: true,
  }).trim();
const key = crypto.randomUUID();
const server = startSync({
  SHED_DATA: join(root, "server"),
  SHED_PORT: "0",
  SHED_OWNER_KEY: key,
});
const owner = { url: server.server.url.origin, key };
const samples: {
  phase: string;
  pickup: number;
  checkout: number;
  checks: number;
  total: number;
}[] = [];
try {
  mkdirSync(repo);
  git("init", "-b", "main");
  git("lfs", "install", "--local");
  git("lfs", "track", "*.bin");
  writeFileSync(join(repo, "texture.bin"), Buffer.alloc(16 * 1024 * 1024, 23));
  for (let d = 0; d < 32; d++) {
    const folder = join(repo, "scene-" + d);
    mkdirSync(folder);
    for (let i = 0; i < 32; i++)
      writeFileSync(
        join(folder, "item-" + i + ".txt"),
        "sprite " + d + " " + i + "\n",
      );
  }
  writeFileSync(join(repo, ".gitignore"), "/.generated\n");
  writeFileSync(
    join(repo, "check.mjs"),
    [
      'import {existsSync,statSync,writeFileSync} from "node:fs";',
      'if(existsSync(".generated")||statSync("texture.bin").size!==16777216||!existsSync("scene-31/item-31.txt"))process.exit(17);',
      'writeFileSync(".generated","job only");',
      'if(process.argv[2]==="fail")process.exit(3);',
    ].join("\n"),
  );
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "Test scene",
  );
  const head = git("rev-parse", "HEAD");
  const tree = git("rev-parse", "HEAD^{tree}");
  const { code } = await runnerCall(owner, "pair", {});
  const child = spawn(
    process.execPath,
    [
      "sync/runner.ts",
      "--pair-env",
      "--server",
      owner.url,
      "--repo",
      repo,
      "--state-dir",
      join(root, "state"),
      "--worker",
      process.execPath,
      "--allow",
      "actions",
      "--action",
      "Check=bun check.mjs",
      "--action",
      "Fail=bun check.mjs fail",
    ],
    {
      env: { ...env, SHED_PAIR_CODE: code },
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    },
  );
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout! });
  let times: Record<string, number> = {};
  lines.on("line", (line) => {
    const time = performance.now();
    if (line.startsWith("Ready for work")) times.ready = time;
    if (line.startsWith("Preparing ")) times.prepare = time;
    if (line === "Checking the workspace files") times.checked = time;
    if (line.startsWith("Running ")) times.started = time;
    if (line.startsWith("Finished ")) times.done = time;
  });
  const until = async (test: () => boolean) => {
    const end = Date.now() + 45000;
    while (!test()) {
      assert(
        child.exitCode === null && Date.now() < end,
        "Runner stopped or timed out during " +
          (times.started
            ? "execution"
            : times.checked
              ? "file checks"
              : times.prepare
                ? "checkout"
                : "pickup"),
      );
      await delay(20);
    }
  };
  try {
    let device: Device | undefined;
    for (let i = 0; i < 100 && !device; i++) {
      await delay(50);
      device = (await runnerCall<Device[]>(owner, ""))[0];
    }
    assert(device);
    await runnerCall(owner, "approve", { id: device.id });
    await until(() => !!times.ready);
    for (const [phase, wait] of [
      ["cold", 0],
      ["failure", 350],
      ["retry", 500],
      ["repeat", 650],
      ["failure", 450],
      ["retry", 350],
      ["repeat", 700],
    ] as const) {
      await delay(wait);
      const id = crypto.randomUUID();
      const fail = phase === "failure";
      times = {};
      const start = performance.now();
      await runnerCall(owner, "submit", {
        id,
        head,
        tree,
        patch: "",
        device: device.id,
        kind: "action",
        action: fail ? "Fail" : "Check",
      });
      await until(() => !!times.done);
      const result = await runnerCall(owner, "status", { id });
      assert.equal(result.state, fail ? "failed" : "done");
      if (fail) assert.match(result.result.error, /exited with code 3/);
      assert(!result.result.patch && !existsSync(join(repo, ".generated")));
      assert(times.prepare && times.checked && times.started);
      const sample = {
        phase,
        pickup: Math.round(times.prepare - start),
        checkout: Math.round(times.checked - times.prepare),
        checks: Math.round(times.started - times.checked),
        total: Math.round(times.done - start),
      };
      console.log(JSON.stringify(sample));
      samples.push(sample);
    }
    git("config", "filter.lfs.process", "git-lfs filter-process --skip");
    git("config", "filter.lfs.smudge", "git-lfs smudge --skip -- %f");
    const id = crypto.randomUUID();
    times = {};
    await runnerCall(owner, "submit", {
      id,
      head,
      tree,
      patch: "",
      device: device.id,
      kind: "action",
      action: "Check",
    });
    const deadline = Date.now() + 45000;
    for (;;) {
      const result = await runnerCall(owner, "status", { id });
      assert(
        !times.started && Date.now() < deadline,
        "Expected preflight to stop before running Check",
      );
      if (result.state === "failed") {
        assert.match(result.result.error, /Git LFS content is missing/);
        break;
      }
      await delay(100);
    }
    await runnerCall(owner, "revoke", { id: device.id });
    await until(
      () =>
        git("worktree", "list", "--porcelain").split("worktree ").length === 2,
    );
  } finally {
    lines.close();
    if (child.exitCode === null) child.kill();
    await closed;
  }
  const warm = samples.slice(1);
  const avg = (key: "pickup" | "checkout" | "checks" | "total") =>
    Math.round(warm.reduce((sum, s) => sum + s[key], 0) / warm.length);
  console.log(
    JSON.stringify({
      warm: warm.length,
      pickup: avg("pickup"),
      checkout: avg("checkout"),
      checks: avg("checks"),
      total: avg("total"),
      byPhase: Object.fromEntries(
        ["failure", "retry", "repeat"].map((phase) => {
          const group = warm.filter((s) => s.phase === phase);
          return [
            phase,
            Math.round(
              group.reduce((sum, s) => sum + s.total, 0) / group.length,
            ),
          ];
        }),
      ),
    }),
  );
} finally {
  await server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
}
