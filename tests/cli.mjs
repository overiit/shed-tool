import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
const root = mkdtempSync(join(tmpdir(), "shed package "));
const cwd = join(root, "example");
mkdirSync(cwd);
const win = process.platform === "win32";
const name = win ? "shed.exe" : "shed";
const options = {
  cwd,
  encoding: "utf8",
  env: { ...process.env, HOME: root, LOCALAPPDATA: root, USERPROFILE: root },
};
try {
  execFileSync(resolve("out/package", name), ["install", "--no-path"], options);
  const file = join(root, win ? "Shed/bin" : ".local/bin", name);
  const run = (...args) => execFileSync(file, args, options);
  assert.match(run("runner", "--help"), /--pair/);
  assert.match(run("sync", "--help"), /--port/);
  run("init", "-b", "main");
  writeFileSync(join(cwd, "note"), "one");
  run("add", "note");
  run(
    "-c",
    "user.name=Tester",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "Initial",
  );
  assert.equal(JSON.parse(run("repo", "status")).branch, "main");
  const primary = run("rev-parse", "HEAD");
  const side = JSON.parse(run("new", "WIP test!")).path;
  assert.match(run("worktree", "list"), /wip-test/);
  run(
    "-C",
    side,
    "-c",
    "user.name=Tester",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--allow-empty",
    "-m",
    "Draft",
  );
  execFileSync(file, ["new", "Nested"], { ...options, cwd: side });
  assert.equal(run("rev-parse", "nested"), primary);
  assert.notEqual(run("rev-parse", "wip-test"), primary);
  writeFileSync(join(cwd, "note"), "two");
  assert.ok(JSON.parse(run("checkpoint")));
  console.log(
    "Package installation, sync and runner dispatch, Git, worktrees and checkpoints passed",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
