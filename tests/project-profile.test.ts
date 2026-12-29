import { blank } from "../src/state";
import { test, expect } from "bun:test";
import {
  profiles,
  saveDiscovered,
  suggestions,
  canDiscover,
  scriptKey,
  previewScript,
} from "../src/project-profile";
const detect = (files: string[], data: unknown) => {
  const paths = ["package.json", ...files];
  return suggestions(profiles(paths)[0], paths, JSON.stringify(data));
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
  expect(profiles(["src/project.godot", "package.json", "Cargo.toml"])).toEqual(
    ["Godot", "JavaScript", "Rust"],
  );
  expect(profiles(["demo/package.json"])).toEqual(["Other"]);
  expect(profiles(["project.godot", "package.json"])).toEqual([
    "Godot",
    "JavaScript",
  ]);
  expect(profiles(["project.godot", "Cargo.toml"])).toEqual(["Godot", "Rust"]);
  expect(() => suggestions(".NET", ["test.csproj", "demo.csproj"])).toThrow(
    "Multiple",
  );
  expect(suggestions("Rust", ["Cargo.toml"]).map((r) => r.command)).toEqual([
    "cargo build",
    "cargo test",
    "cargo check",
  ]);
  expect(suggestions("Python", ["requirements.txt"])).toEqual([]);
});

test("desktop commands require a conventional Tauri manifest and Rust package", () => {
  const paths = [
    "package.json",
    "src-tauri/Cargo.toml",
    "src-tauri/tauri.conf.json",
  ];
  expect(profiles(paths)).toEqual(["JavaScript", "Tauri"]);
  expect(profiles(paths.slice(0, 2))).toEqual(["JavaScript"]);
  expect(canDiscover(profiles(paths))).toBe(true);
  expect(canDiscover(profiles(["project.godot"]))).toBe(false);
  expect(suggestions("Tauri", paths).map((a) => a.command)).toEqual([
    "cargo check --manifest-path src-tauri/Cargo.toml",
    "cargo test --manifest-path src-tauri/Cargo.toml",
  ]);
});
test("safe fixed script names and simple wrappers expose the local command and hooks", () => {
  const scripts = {
    verify: "check",
    preverify: "before",
    postverify: "after",
    preview: "dev",
    "test:ci": "run",
    "verify && other": "ignored",
  };
  expect(detect(["bun.lock"], { scripts }).map((r) => r.command)).toEqual([
    "bun run verify",
    "bun run preview",
    "bun run test:ci",
  ]);
  expect(scriptKey("bun run test:ci")).toBe("test:ci");
  for (const bad of [
    "bun run x && echo",
    "npm run x;",
    "bun run x\nnew",
    "other run bad",
    "npm run --foo",
  ])
    expect(scriptKey(bad)).toBeUndefined();
  expect(previewScript("verify", JSON.stringify({ scripts }))).toEqual(
    detect([], { scripts })[0].scripts!,
  );
  expect(() => previewScript("missing", JSON.stringify({ scripts }))).toThrow(
    "No matching",
  );
});

test("long script definitions cannot hide hooks in a truncated preview", () => {
  expect(() =>
    previewScript(
      "dev",
      JSON.stringify({ scripts: { dev: "x".repeat(8193) } }),
    ),
  ).toThrow("too long");
  expect(
    previewScript(
      "dev",
      JSON.stringify({ scripts: { dev: "check\u202e" } }),
    )[0],
  ).toContain("\\u202e");
});

test("oversized hooks only hide the affected commands", () => {
  const notices: string[] = [];
  const selected = suggestions(
    "JavaScript",
    [],
    JSON.stringify({
      scripts: {
        dev: "vite",
        predev: "x".repeat(8193),
        test: "check\u007f\u061c\u00ad",
      },
    }),
    (m) => notices.push(m),
  );
  expect(notices[0]).toContain("Skipped dev");
  expect(selected).toHaveLength(1);
  expect(selected[0].scripts).toEqual(['test = "check\\u007f\\u061c\\u00ad"']);
});
test("local actions roll back failed writes, omit script text and block duplicates", async () => {
  const p = blank();
  const items = detect(["bun.lock"], {
    scripts: { test: "private script body" },
  });
  await expect(
    saveDiscovered(p, items, async () => {
      throw Error("quota");
    }),
  ).rejects.toThrow("quota");
  expect(p.entries).toHaveLength(0);
  await saveDiscovered(p, items, async () => {});
  expect(p.entries[0]).toMatchObject({
    body: "bun run test",
    localOnly: true,
    privateAction: true,
  });
  expect(JSON.stringify(p.entries)).not.toContain("private script body");
  await expect(saveDiscovered(p, items, async () => {})).rejects.toThrow(
    "Check again",
  );
  expect(p.entries).toHaveLength(1);
});
