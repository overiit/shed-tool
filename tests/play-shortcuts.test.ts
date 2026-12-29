import { test, expect } from "bun:test";
import {
  approved,
  assignShortcut,
  forgetShortcuts,
} from "../src/play-shortcuts";
import { entry } from "../src/state";

test("local approvals are bound to an exact command in one checkout", () => {
  const root = "/a";
  const run = {
    ...entry("action", "Dev server", "bun run dev"),
    revision: "1",
  };
  const build = entry("action", "Build", "bun run build");
  const before = entry("action", "Prepare", "cargo build");
  const entries = [run, build, before];
  const stored = new Map<string, string>();
  const snapshot = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
      getItem: (k: string) => stored.get(k),
    },
  });
  try {
    expect(approved(root, entries)).toEqual({});
    assignShortcut(root, entries, run, "run");
    expect(approved("/b", entries)).toEqual({});
    expect(approved(root, [{ ...run, body: "other command" }])).toEqual({});
    expect(approved(root, [{ ...run, revision: "2" }]).run?.id).toBe(run.id);
    expect(approved(root, [{ ...run, deleted: true }])).toEqual({});
    expect(approved(root, [{ ...run, title: "Different" }])).toEqual({});
    assignShortcut(root, entries, build, "build");
    expect(approved(root, entries)).toEqual({ run, build });
    assignShortcut(root, entries, before, "prepare");
    expect(approved(root, entries)).toEqual({ prepare: before, build });
    assignShortcut(root, entries, before, "");
    expect(approved(root, entries)).toEqual({ build });
    forgetShortcuts(root, root);
    expect(approved(root, entries)).toEqual({});
  } finally {
    if (snapshot) Object.defineProperty(globalThis, "localStorage", snapshot);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
