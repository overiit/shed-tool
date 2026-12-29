import { browserFixture } from "./browser-fixture.mjs";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("workspace-start", async (p) => {
  const network = [];
  p.on("request", (r) => {
    if (r.resourceType() !== "font") network.push(r.url());
  });
  await p.setViewportSize({ width: 900, height: 736 });
  const source = p.locator(".workspaceSource");
  const selected = p.locator(".sourceVersion strong");
  const text = async (s) => source.getByText(s).first().waitFor();
  const shot = (name) =>
    p.screenshot({ path: ".context/screens/" + name + ".png" });
  const button = (name) => p.getByRole("button", { name, exact: true });
  const change = (v) => p.evaluate((next) => window.change(next), v);
  const base = p.getByLabel("Start from");
  const prompt = p.getByLabel("Workspace prompt");
  await text(/2 uncommitted changes/);
  await text(/any commits only on evening-lighting/);
  const start = (next) => p.evaluate((v) => window.start(v), next);
  assert.deepEqual(await start({}), {
    name: "lighting",
    base: "ed9a175f" + "1".repeat(32),
  });
  assert.equal(
    await start({
      branches: [{ name: "main", primary: true, head: "11223344" }],
    }),
    undefined,
  );
  assert.equal(await selected.innerText(), "main");
  assert.match(await source.innerText(), /ed9a175f/);
  assert(!(await base.isVisible()));
  await prompt.fill("Make the dining room a little warmer after sunset.");
  assert(!(await p.evaluate(() => window.stale({ changes: [] }))));
  assert(
    await p.evaluate(() =>
      window.stale({
        changes: [{ path: "dining-room.tscn" }, { path: "lighting.gd" }],
      }),
    ),
  );
  assert(
    await p.evaluate(() =>
      window.stale({
        branches: [{ name: "main", primary: true, head: "33da22ed" }],
      }),
    ),
  );
  assert(!(await p.evaluate(() => window.stale({}))));
  await button("Review changes").click();
  assert(await p.evaluate(() => window.reviewed));
  await p.evaluate(() => window.task());
  await text(/Attachments/);
  await prompt.focus();
  await shot("workspace-source");
  await button("Start in new workspace").click();
  assert.deepEqual(await p.evaluate(() => window.created), {
    base: "main",
    empty: false,
    named: false,
    manual: "",
  });
  await p.locator(".workspaceAdvanced summary").click();
  await p
    .locator(".branchPath small")
    .getByText("evening-lighting-2")
    .waitFor();
  await p.getByLabel("Name with Codex using prompt text").check();
  await base.selectOption("evening-lighting");
  assert.match(await prompt.inputValue(), /dining room/);
  assert.equal(await selected.innerText(), "evening-lighting");
  assert.equal((await start({})).base, "61a2b050" + "2".repeat(32));
  await button("Create empty workspace").click();
  assert.deepEqual(await p.evaluate(() => window.created), {
    base: "evening-lighting",
    manual: "evening-lighting",
    empty: true,
    named: true,
  });
  const main = { name: "main", head: "ed9a175f", primary: true };
  await change({
    branch: "main",
    head: main.head,
    branches: [main],
    upstream: "origin/main",
    behind: 2,
    changes: [{ path: "room.tscn" }],
  });
  await text(/selected base evening-lighting is unavailable/);
  assert(await button("Create empty workspace").isDisabled());
  await base.selectOption("main");
  await text(/2 commits missing/);
  await text(/1 uncommitted change stays/);
  await p.setViewportSize({ width: 900, height: 800 });
  await shot("workspace-behind");
  await p.locator(".workspaceAdvanced summary").click();
  await change({
    branches: [main, { name: "origin/main", head: "1a244fd1", remote: true }],
  });
  await text(/origin\/main differs/);
  assert.doesNotMatch(await source.innerText(), /commits missing/);
  await change({
    branches: [],
    worktrees: [{ branch: "main" }],
    branch: "main",
    head: "",
    changes: [],
    remote: "",
  });
  await text(/No commits/);
  assert.equal((await start({})).base, undefined);
  await change({ branches: [main], branch: "fresh", head: "", changes: [] });
  await p.locator(".workspaceAdvanced summary").click();
  await base.selectOption("fresh");
  await text(/No commits/);
  assert.equal((await start({})).base, "fresh");
  await base.selectOption("main");
  await p.locator(".workspaceAdvanced summary").click();
  await change({ worktrees: [{ bare: true }] });
  await text(/no primary checkout/);
  assert(await button("Start in new workspace").isDisabled());
  await p.setViewportSize({ width: 400, height: 670 });
  const name = "feature/" + "a".repeat(85);
  await change({ branches: [{ name, primary: true, head: "11223344" }] });
  await text(name);
  await p.locator(".workspaceAdvanced summary").click();
  assert(
    await p
      .locator(".newTreePage")
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
  );
  assert.deepEqual(network, []);
  console.log(
    "New workspace source, task, updates, edits, missing bases, narrow layout and no network passed",
  );
});
