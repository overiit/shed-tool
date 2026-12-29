import { test, expect } from "bun:test";
import { blank } from "../src/state";
import type { Repo } from "../src/native";
import {
  branchChoices,
  inShed,
  workspaceName,
  treeKey,
} from "../src/workspace-branches";
const head = "abcde12345";
const tree = (branch: string) => ({
  head,
  path: "/dev/" + branch,
  branch,
  locked: false,
  bare: false,
});
test("A checkout needs local activity, a title or a pin", () => {
  const p = blank(),
    t = tree("constructor");
  expect(inShed(p, t)).toBe(false);
  p.active[t.branch] = "first";
  expect(inShed(p, t)).toBe(true);
  delete p.active[t.branch];
  p.openedPaths = [t.path];
  expect(inShed(p, { ...t, branch: "changed" })).toBe(true);
  p.openedPaths = [];
  p.workspaceModes = { [t.path]: "pinned" };
  expect(inShed(p, t)).toBe(true);
  expect(treeKey(tree(""))).toBe("detached-abcde123");
});
test("Offer each branch once and prefer an existing checkout", () => {
  const main = tree("main"),
    side = tree("side");
  const repo = {
    worktrees: [main, side, { ...tree("gone"), prunable: true }],
    branches: [
      "main",
      "side",
      "gone",
      "art",
      "origin/main",
      "origin/art",
      "origin/audio/mix",
    ].map((name) => ({ name, head, remote: name.startsWith("origin/") })),
  } as Repo;
  const list = branchChoices(repo, [main]);
  expect(list.map((b) => b.name)).toEqual(["side", "art", "audio/mix"]);
  expect(list[0].tree).toBe(side);
  expect(list[2].ref).toBe("origin/audio/mix");
});
test("Workspace names stay distinct even with repeated AI output", () => {
  expect(workspaceName(" Kitchen\nDetails", ["kitchen", "Kitchen 2"])).toBe(
    "Kitchen 3",
  );
  expect(() => workspaceName(" ", [])).toThrow();
});
