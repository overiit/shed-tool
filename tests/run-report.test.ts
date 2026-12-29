import { test, expect } from "bun:test";
import type { Terminal } from "@xterm/xterm";
import type { TerminalTab } from "../src/terminal";
import { newChat } from "../src/state";
import { logTail, redactLine, canReport, runSummary } from "../src/run-report";

const root = ["C:", "Users", "Example Person", "demo (2)"].join("\\");
function output(lines: string[], wrapped: number[] = []) {
  return {
    buffer: {
      normal: {
        length: lines.length,
        getLine: (i: number) => ({
          isWrapped: wrapped.includes(i),
          translateToString: () => lines[i],
        }),
      },
    },
  } as unknown as Terminal;
}

test("run logs redact credentials, home paths, command echoes and control characters", () => {
  const lines = [
    "echo sensitive",
    "SAMPLE_TOK",
    "EN=sensitive",
    "Authorization: Basic sensitive",
    "https://name:sensitive@example.test",
    ["-----BEGIN", "PRIVATE", "KEY-----"].join(" "),
    "a".repeat(55),
    "api key: sensitive",
    "DB_PASS=sensitive",
    "DB_PASS=",
    "sensitive",
    "PASSW",
    "ORD=sensitive",
    "Model updated",
  ];
  const value = logTail(output(lines, [2]), root, "echo sensitive");
  expect(value).not.toContain("sensitive");
  expect(value).toContain("Model updated");
  expect(redactLine(root + "\\level.ts", root)).toBe("<workspace>\\level.ts");
  expect(redactLine("/home/example/data", root)).toBe("~/data");
  expect(redactLine("Hello\u202eworld", root)).toBe("Helloworld");
});
test("keeps actionable diagnostics, route names and branch labels", () => {
  const lines = [
    "SyntaxError: Unexpected token",
    "make: *** [all] Error 2",
    "GET /users/42 500 Internal Error",
    "fix/token-refresh",
    "/opt/build/very-long-installation-directory-name",
    "b".repeat(40),
    "=".repeat(55),
  ];
  expect(logTail(output(["make", ...lines]), root, "make")).toBe(
    lines.join("\n"),
  );
  expect(redactLine("/home/bob: permission denied", root)).toBe(
    "~: permission denied",
  );
});
test("tail skips partial lines and preserves only bounded output", () => {
  const lines = Array.from(
    { length: 200 },
    (_, i) => i + " " + "short line ".repeat(20),
  );
  const value = logTail(output(lines), root);
  expect(value.startsWith("[earlier output omitted]")).toBe(true);
  expect(value.length).toBeLessThan(6100);
  expect(value).toContain("199 short");
  expect(logTail(output(["incomplete", "end"], [0]), root)).toBe("end");
});
test("reports are scoped to a finished local run and private source chat", () => {
  const chat = newChat("demo");
  const run = {
    name: "Playtest",
    root,
    report: {
      privateThread: chat.id,
      started: 1,
      branch: "demo",
      revision: "abc",
      changed: 2,
    },
  } as TerminalTab;
  expect(canReport(run, chat)).toBe(false);
  run.finished = 2;
  run.exit = 1;
  expect(canReport(run, chat)).toBe(true);
  expect(canReport(run, newChat("demo"))).toBe(false);
  expect(canReport({ ...run, report: undefined }, chat)).toBe(false);
  expect(runSummary(run)).toContain("2 changed files");
  expect(runSummary(run)).toContain("Exit code: 1");
});
