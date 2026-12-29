import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

test("verification reads the index including spaces, binary files and repeated objects", () => {
  const cwd = mkdtempSync(join(tmpdir(), "verify-shed-"));
  const env = { ...process.env };
  for (const name of Object.keys(env))
    if (name.startsWith("GIT_")) delete env[name];
  const git = (...args: string[]) => execFileSync("git", args, { cwd, env });
  const run = () =>
    spawnSync(process.execPath, [resolve("tools/verify.ts")], {
      cwd,
      env,
      encoding: "utf8",
    });
  try {
    git("init", "-q");
    git("config", "core.autocrlf", "false");
    expect(run().status).toBe(0);
    for (const name of ["same bytes", "demo-first", "empty"]) {
      writeFileSync(join(cwd, name), name === "empty" ? "" : "notes\n");
    }
    git("add", "--all");
    const path = join(cwd, "same bytes");
    writeFileSync(path, "bad \u2019\n");
    expect(run().status).toBe(0);
    git("add", "--all");
    writeFileSync(path, "fixed\n");
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("same bytes 1 U+2019");
    writeFileSync(path, "sk-" + "q".repeat(40));
    git("add", "--all");
    expect(run().stderr).toContain("Review private data");
    mkdirSync(join(cwd, "docs/images"), { recursive: true });
    writeFileSync(path, "fixed\n");
    writeFileSync(
      join(cwd, "docs/images/chat.png"),
      Buffer.from([1, 2, 0, 10]),
    );
    git("add", "--all");
    expect(run().stderr).toContain("Invalid screenshot");
    writeFileSync(
      join(cwd, "docs/images/chat.png"),
      Buffer.from("89504e470d0a1a0a0000000049454e44ae426082", "hex"),
    );
    git("add", "--all");
    expect(run().status).toBe(0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 15000);
