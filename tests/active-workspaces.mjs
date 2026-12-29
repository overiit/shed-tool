import { browserFixture } from "./browser-fixture.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", async (_, open) => {
  const p = await open(() => {
    const root = "/studio/kitchen",
      head = "b".repeat(40);
    const worktrees = [
      { path: root, branch: "main", head },
      { path: "/studio/dusk", branch: "light/dusk", head },
    ];
    const branches = ["main", "light/dusk", "oven", "origin/light/sun"].map(
      (name) => ({
        name,
        head,
        primary: name === "main",
        remote: name.startsWith("origin/"),
      }),
    );
    window.requests = [];
    window.branchFixture = ({ root: path, op, args }) => {
      if (op === "title") {
        window.requests.push({ op, args });
        if (window.offline) throw Error("Agent offline");
        return { text: "Kitchen Shadows" };
      }
      if (op === "worktree") {
        window.requests.push({ op, args });
        const t = { branch: args.name, path: "/studio/" + args.name, head };
        worktrees.push(t);
        return t;
      }
      if (op === "remoteUrl") return "";
      if (op === "open" || op === "status")
        return {
          root: path,
          head,
          worktrees,
          branches,
          branch: worktrees.find((t) => t.path === path)?.branch || "main",
          remote: "origin",
          upstream: "",
          ahead: 0,
          behind: 0,
          changes: [],
          operation: null,
          stashes: [],
          checkpoints: [],
        };
    };
  });
  p.setDefaultTimeout(4500);
  const rows = p.locator(".workspaceList .branchrow");
  const add = p.getByTitle("Add workspace from branch", { exact: true });
  await add.waitFor();
  const appearance = (button) =>
    button.evaluate((el) => ({
      height: el.offsetHeight,
      color: getComputedStyle(el.querySelector("svg")).color,
    }));
  const more = p.getByTitle("More creation options");
  const create = p.getByRole("button", { name: "New workspace", exact: true });
  assert.deepEqual(await appearance(more), await appearance(create));
  await more.click();
  await p.getByRole("button", { name: "Investigate", exact: true }).waitFor();
  await p.keyboard.press("Escape");
  assert.equal(await rows.count(), 1);
  const choose = async (query, title) => {
    await add.click();
    const input = p.getByLabel("Find a branch", { exact: true });
    if (query === "dusk")
      await p.screenshot({
        path: ".context/screens/branch-picker.png",
        clip: { x: 0, y: 0, width: 620, height: 760 },
      });
    await input.fill(query);
    await input.press("Enter");
    await rows.filter({ hasText: title }).first().waitFor();
  };
  await choose("dusk", "Kitchen Shadows");
  assert.equal(await rows.count(), 2);
  await choose("oven", "Kitchen Shadows 2");
  await choose("light/sun", "Kitchen Shadows 3");
  await create.click();
  await p.getByLabel("Workspace prompt").fill("Light the baking area");
  await p.getByRole("button", { name: "Create empty workspace" }).click();
  await rows.filter({ hasText: "Kitchen Shadows 4" }).waitFor();
  const requests = await p.evaluate(() => window.requests);
  assert.deepEqual(
    requests.filter((r) => r.op === "worktree").map((r) => r.args),
    [
      { name: "oven", existing: true, expected: "b".repeat(40) },
      {
        name: "light/sun",
        base: "origin/light/sun",
        trackingHead: "b".repeat(40),
      },
      { name: "kitchen-shadows-4", base: undefined },
    ],
  );
  const titles = requests.filter((r) => r.op === "title");
  assert.equal(titles.length, 4);
  assert.ok(
    titles.every((t) => t.args.readOnly && t.args.provider === "codex"),
  );
  assert.equal(titles.at(-1).args.prompt, "Light the baking area");
  await p.screenshot({
    path: ".context/screens/active-workspaces.png",
    clip: { x: 0, y: 0, width: 400, height: 740 },
  });
  await p.evaluate(() => (window.offline = true));
  await create.click();
  await p.getByLabel("Workspace prompt").fill("Offline workspace");
  await p.getByRole("button", { name: "Create empty workspace" }).click();
  await rows.filter({ hasText: "offline-workspace" }).waitFor();
  await p.evaluate(() => (window.offline = false));
  await rows.filter({ hasText: "Main workspace" }).click();
  await rows.filter({ hasText: "offline-workspace" }).click();
  await rows.filter({ hasText: "Kitchen Shadows 5" }).waitFor();
});
