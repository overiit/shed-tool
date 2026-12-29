import { test, expect } from "bun:test";
import {
  shortcuts,
  replacements,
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
    const approved = (key: string, items: typeof entries) =>
      shortcuts(key, items).saved;
    expect(approved(root, entries)).toEqual({});
    assignShortcut(root, root, run, "run");
    expect(approved("/b", entries)).toEqual({});
    expect(approved(root, [{ ...run, body: "other command" }])).toEqual({});
    expect(shortcuts(root, [{ ...run, revision: "2" }]).saved.run?.id).toBe(
      run.id,
    );
    expect(approved(root, [{ ...run, deleted: true }])).toEqual({});
    expect(approved(root, [{ ...run, title: "Different" }])).toEqual({});
    assignShortcut(root, root, build, "build");
    expect(approved(root, entries)).toEqual({ run, build });
    const check = entry("action", "Tests", "bun test");
    assignShortcut(root, root, check, "test");
    expect(shortcuts(root, entries).lapsed).toBeUndefined();
    expect(approved(root, [...entries, check])).toEqual({
      run,
      build,
      test: check,
    });
    assignShortcut(root, root, before, "prepare");
    expect(approved(root, [...entries, check])).toEqual({
      prepare: before,
      build,
      test: check,
    });
    assignShortcut(root, root, check, "");
    expect(approved(root, entries)).toEqual({ prepare: before, build });
    const renamed = [run, build, { ...before, title: "Peer update" }];
    expect(shortcuts(root, renamed).lapsed).toBe("prepare");
    expect(shortcuts(root, [build]).lapsed).toBe("prepare");
    assignShortcut(root, root, build, "build");
    expect(shortcuts(root, [build]).lapsed).toBe("prepare");
    expect(
      replacements(shortcuts(root, entries).stored, "run", run.id),
    ).toEqual(["Prepare"]);
    assignShortcut(root, root, before, "");
    expect(approved(root, entries)).toEqual({ build });
    forgetShortcuts(root, root);
    expect(approved(root, entries)).toEqual({});
    assignShortcut(root, root, run, "run");
    const [key] = stored.keys();
    stored.set(key!, "{");
    expect(shortcuts(root, entries).invalid).toBe(true);
    expect(shortcuts(root, entries).lapsed).toBe("run");
  } finally {
    if (snapshot) Object.defineProperty(globalThis, "localStorage", snapshot);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
