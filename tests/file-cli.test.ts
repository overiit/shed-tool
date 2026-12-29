import { test, expect } from "bun:test";
import { activityLabel, mergeActivity } from "../src/Activity";
import { diagnose } from "../tools/doctor";
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("Shed operations have file labels through both provider shells", () => {
  const event = { id: "a", type: "tool", callId: "x" };
  for (const [text, label] of [
    ["Bash shed files src", "List files src"],
    [
      "powershell.exe -NoProfile -Command \"shed.exe read 'a b' 2 4\"",
      "Read 'a b' 2 4",
    ],
    ["/bin/bash -lc 'shed search query src'", "Search query src"],
    [
      '& "C:\\Program Files\\Shed\\shed.exe" edit --dry-run -',
      "Validate edits",
    ],
    ["Bash echo private | shed edit -", "Edit files"],
    ["shed edit private", "Edit files"],
  ]) {
    const [merged] = mergeActivity([
      { ...event, text },
      { ...event, text: "", exitCode: 1, detail: "failed" },
    ]);
    expect(activityLabel(merged)).toEqual({ type: "File", label });
    expect(merged.detail).toBe("failed");
  }
  for (const text of [
    "git status",
    "echo shed read",
    "unshed files",
    "shed status",
  ])
    expect(activityLabel({ ...event, text, exitCode: 0 }).type).toBe("Shell");
});
test("doctor checks executables, invalid overrides and inaccessible directories without leaking environment", () => {
  const dir = mkdtempSync(join(tmpdir(), "shed doctor "));
  try {
    const missing = join(dir, "missing");
    const env = {
      PATH: dir,
      CHROMIUM: missing,
      PLAYWRIGHT_BROWSERS_PATH: missing,
      TOKEN: "secret-value",
    };
    const failures = diagnose(dir, missing, missing, env);
    for (const name of [
      "git",
      "Workspace access",
      "Temporary directory",
      "shed-agent",
    ])
      expect(failures.find((c) => c.name === name)?.status).toBe("error");
    expect(
      failures.find((c) => c.name === "Playwright Chromium")?.fix,
    ).toContain("bunx playwright install");
    expect(
      failures.filter((c) => c.status !== "ok").every((c) => !!c.fix),
    ).toBe(true);
    expect(JSON.stringify(failures)).not.toContain("secret-value");
    const file = join(dir, process.platform === "win32" ? "git.exe" : "git");
    writeFileSync(file, "fixture", { mode: 0o755 });
    const checks = diagnose(dir, dir, dir, { ...env, CHROMIUM: file });
    for (const name of [
      "git",
      "Workspace access",
      "Temporary directory",
      "Playwright Chromium",
    ])
      expect(checks.find((c) => c.name === name)?.status).toBe("ok");
    expect(readdirSync(dir)).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
