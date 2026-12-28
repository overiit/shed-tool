import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const cwd = mkdtempSync(join(tmpdir(), "shed-version-"));
const git = (...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const write = (file, data) => writeFileSync(join(cwd, file), data);
const read = (file) => readFileSync(join(cwd, file), "utf8").trim();
let run = 90;
function stamp(expected, base) {
  if (base) {
    write("VERSION", base + "\n");
    git("add", "VERSION");
  }
  if (base !== null)
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-qm",
      "Release fixture",
    );
  write("env", "");
  write("output", "");
  execFileSync("bun", [resolve("sync/stamp.ts")], {
    cwd,
    env: {
      ...process.env,
      GITHUB_SHA: git("rev-parse", "HEAD"),
      GITHUB_RUN_NUMBER: String(++run),
      GITHUB_ENV: join(cwd, "env"),
      GITHUB_OUTPUT: join(cwd, "output"),
    },
  });
  assert.equal(read("env"), "SHED_VERSION=" + expected);
  assert.equal(read("output"), "version=" + expected);
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, expected);
  assert.ok(read("sync/release.ts").includes(JSON.stringify(expected)));
}
try {
  git("init", "-b", "main", "-q");
  for (const name of ["sync", "src-tauri"]) mkdirSync(join(cwd, name));
  write("src-tauri/tauri.conf.json", "{}");
  stamp("0.2.20", "0.2.20");
  stamp("0.2.21");
  stamp("0.2.21", null);
  stamp("0.3.0", "0.3.0");
  stamp("0.3.1");
  stamp("1.0.0", "1.0.0");
  console.log("Patch, rerun, minor and major releases verified");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
