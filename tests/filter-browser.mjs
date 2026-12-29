import assert from "node:assert/strict";
import { browserFixture } from "./browser-fixture.mjs";
await browserFixture("filter-browser", async (p) => {
  const search = p.getByLabel("Filter workspaces");
  await search.fill("service");
  await search.press("Enter");
  await p.getByTitle("Previous workspace").click();
  await search.fill("dusk");
  await search.press("ArrowDown");
  await p.keyboard.press("Enter");
  assert.deepEqual(await p.evaluate(() => window.selected), [
    ["/night", "1"],
    ["/dusk"],
    ["/dusk"],
  ]);
  await p.getByTitle("Open chats").click();
  assert.equal(await p.getByText("New chat").count(), 0);
  await search.press("Escape");
  assert.equal(await p.locator(".workspaceList .branchrow").count(), 3);
});
