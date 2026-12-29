import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
  symlinkSync,
  existsSync,
} from "node:fs";
import assert from "node:assert/strict";
const root = mkdtempSync(join(tmpdir(), "shed package "));
const cwd = join(root, "example");
mkdirSync(cwd);
const win = process.platform === "win32";
const name = win ? "shed.exe" : "shed";
const options = {
  cwd,
  encoding: "utf8",
  env: {
    ...process.env,
    SHED_WORKSPACE: "",
    SHED_READ_ONLY: "0",
    HOME: root,
    LOCALAPPDATA: root,
    USERPROFILE: root,
  },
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
  const invoke = (args, input, env = {}) =>
    spawnSync(file, args, {
      ...options,
      input,
      env: { ...options.env, ...env },
    });
  const reject = (args, input) => {
    const result = invoke(args, input);
    assert.equal(result.status, 1, result.stdout);
    assert.ok(result.stderr);
  };
  assert.ok(JSON.parse(run("doctor", "--json")).ok);
  assert.match(run("doctor"), /Playwright Chromium/);
  const path = "src/a b.txt";
  mkdirSync(join(cwd, "src"));
  mkdirSync(join(cwd, "src2"));
  writeFileSync(join(cwd, "src2/x"), "needle");
  writeFileSync(join(cwd, ".gitignore"), "ignored\n");
  writeFileSync(join(cwd, "src/ignored"), "needle");
  const original = "\u2603 Needle\r\nrepeat repeat\r\n";
  const contents = () => readFileSync(join(cwd, path), "utf8");
  writeFileSync(join(cwd, path), original);
  assert.deepEqual(JSON.parse(run("files", "src", "--json")), [path]);
  assert.equal(run("read", path, "2", "2").trim(), "2\trepeat repeat");
  assert.equal(JSON.parse(run("read", path, "--json")).text, original);
  assert.match(run("search", "needle", "src"), /a b.txt:1:3:/);
  assert.equal(run("search", "needle", "src", "--case-sensitive"), "");
  assert.equal(
    JSON.parse(run("search", "n.e+dl.", "src", "--regex", "--json")).hits
      .length,
    1,
  );
  for (const args of [
    ["read", path, "0"],
    ["read", path, "2", "1"],
    ["read", path, "1.2"],
    ["search", "[", "--regex"],
    ["files", "../"],
    ["search", "needle", ".git"],
    ["edit", "bad json"],
  ])
    reject(args);
  writeFileSync(join(cwd, "binary"), Buffer.from([1, 0, 2]));
  writeFileSync(join(cwd, "large"), Buffer.alloc(2097153, 65));
  writeFileSync(join(root, "private"), "outside");
  symlinkSync(root, join(cwd, "link"), win ? "junction" : "dir");
  const first = { path, old: "Needle", new: "pin" };
  for (const unsafe of [
    "../private",
    join(root, "private"),
    "link/private",
    ".git/config",
    "git~1/config",
    "binary",
    "large",
    "src\\a b.txt",
    "x:stream",
  ]) {
    reject(["read", unsafe]);
    reject(["edit"], JSON.stringify([first, { path: unsafe, create: "bad" }]));
    assert.equal(contents(), original);
  }
  assert.equal(readFileSync(join(root, "private"), "utf8"), "outside");
  assert.doesNotMatch(run("files"), /link/);
  for (const bad of [
    { old: "repeat", new: "x" },
    { old: "pin", new: "x", count: 2 },
    { old: "pin", new: "x", count: null },
    { old: "", new: "x" },
    { old: "pin", new: "x", typo: true },
    { old: "pin", new: "\0" },
    { create: "overwrite" },
  ]) {
    reject(["edit", "-"], JSON.stringify([first, { path, ...bad }]));
    assert.equal(contents(), original);
  }
  reject(["edit"], "[]");
  reject(
    ["edit"],
    JSON.stringify([
      { path: "x", create: "a" },
      { path: "x/y", create: "b" },
    ]),
  );
  assert.ok(!existsSync(join(cwd, "x")));
  const batch = JSON.stringify([
    first,
    { path, old: "pin", new: "thread" },
    { path, old: "repeat", new: "ok", count: 2 },
    { path: "new/f", create: "hello" },
  ]);
  assert.equal(invoke(["edit"], batch, { SHED_READ_ONLY: "1" }).status, 1);
  const dry = invoke(["edit", "--dry-run"], batch);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).dryRun, true);
  assert.equal(contents(), original);
  assert.ok(!existsSync(join(cwd, "new")));
  const fromNested = (name) =>
    spawnSync(file, ["read", name], {
      ...options,
      cwd: join(cwd, "src"),
      env: { ...options.env, SHED_WORKSPACE: cwd },
    });
  assert.equal(fromNested(path).status, 0);
  assert.equal(fromNested("../private").status, 1);
  const applied = invoke(["edit"], batch);
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(JSON.parse(applied.stdout).files, ["new/f", path]);
  assert.equal(contents(), "\u2603 thread\r\nok ok\r\n");
  assert.equal(run("read", "new/f").trim(), "1\thello");
  reject(["edit"], batch);
  console.log(
    "Package installation, sync and runner dispatch, Git, worktrees, checkpoints, doctor and file commands passed",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
