import { test, expect } from "bun:test";
import { profile, suggestions } from "../src/project-profile";
const detect = (files: string[], data: unknown) => {
  const paths = ["package.json", ...files];
  return suggestions(profile(paths), paths, JSON.stringify(data));
};
test("package actions use declared scripts and fixed command names", () => {
  const scripts = {
    dev: "vite",
    predev: "echo prepare",
    postdev: "echo cleanup",
    test: "vitest run",
    build: "vite build",
    deploy: "publish",
    "test && echo unsafe": "never",
    start: "",
    lint: 42,
  };
  const result = detect(["bun.lock"], { scripts });
  expect(result.map((r) => r.command)).toEqual([
    "bun run dev",
    "bun run build",
    "bun run test",
  ]);
  expect(result[0].scripts).toEqual([
    'predev = "echo prepare"',
    'dev = "vite"',
    'postdev = "echo cleanup"',
  ]);
  expect(
    detect(["bun.lockb"], { scripts: { test: "echo no test specified" } }),
  ).toHaveLength(0);
});
test("prefer declared package manager and do not infer ambiguous lockfiles", () => {
  const scripts = { test: "echo tests" };
  for (const [file, manager] of [
    ["bun.lockb", "bun"],
    ["yarn.lock", "yarn"],
    ["pnpm-lock.yaml", "pnpm"],
    ["package-lock.json", "npm"],
  ]) {
    expect(detect([file], { scripts })[0].command).toEqual(
      manager + " run test",
    );
  }
  expect(
    detect(["yarn.lock"], { packageManager: "bun@1.2", scripts })[0].command,
  ).toEqual("bun run test");
  expect(() => detect(["yarn.lock", "bun.lock"], { scripts })).toThrow(
    "Multiple",
  );
  expect(() =>
    detect([], { packageManager: "npm && deploy", scripts }),
  ).toThrow("not supported");
  expect(() => suggestions("JavaScript", [], "broken")).toThrow("parse");
});
test("game projects keep agent workflows and root manifests stay scoped", () => {
  expect(profile(["src/project.godot", "package.json"])).toBe("Godot");
  expect(profile(["demo/package.json"])).toBe("Other");
  expect(profile(["test.csproj", "demo.csproj"])).toBe("Other");
  expect(suggestions("Rust", ["Cargo.toml"]).map((r) => r.command)).toEqual([
    "cargo build",
    "cargo test",
    "cargo check",
  ]);
  expect(suggestions("Python", ["requirements.txt"])).toEqual([]);
});
