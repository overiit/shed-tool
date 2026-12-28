import { desktop } from "./harness.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
await desktop("editor-native", async ({ p, btn, repo, snap, restart }) => {
  const source = p.locator(".sourceEditor .cm-content");
  await p.keyboard.press("Control+Shift+f");
  await p.getByLabel("Search file contents").fill("speed");
  await p
    .locator(".sourceList button")
    .filter({ hasText: "card-asd.gd" })
    .click();
  await source.getByText("var", { exact: true }).waitFor();
  await snap("editor-search");
  const files = p.locator(".fileEditor");
  const browse = files.getByRole("button", { name: "Files", exact: true });
  const search = files.getByTitle("Find in files (Ctrl+Shift+F)");
  await browse.click();
  await files.getByRole("treeitem").first().waitFor();
  await search.click();
  await p.getByText("1 matching line", { exact: true }).waitFor();
  assert.equal(
    await p.getByLabel("Search file contents").inputValue(),
    "speed",
  );
  await source.click();
  await p.keyboard.press("Control+End");
  await p.keyboard.type("var light = true");
  await p.keyboard.press("Control+s");
  await p.getByText("Saved on disk", { exact: true }).waitFor();
  const file = join(repo, "card-asd.gd");
  assert.match(readFileSync(file, "utf8"), /var light = true/);
  await p.keyboard.press("Control+f");
  await p.locator(".cm-search input[name=search]").waitFor();
  await p.keyboard.press("Escape");
  await source.click();
  await p.keyboard.press("Control+End");
  await p.keyboard.type(" # unsaved");
  await btn("Chat");
  await btn("Files");
  await source.getByText("# unsaved").waitFor();
  writeFileSync(file, "changed by peer");
  await source.click();
  await p.keyboard.press("Control+s");
  await p.getByText("File changed on disk", { exact: false }).waitFor();
  assert.equal(readFileSync(file, "utf8"), "changed by peer");
  await btn("Save a copy");
  await p.getByLabel("New file path").fill("new/copy.gd");
  await p.locator(".fileEditor form button.primary").click();
  await p.locator(".sourcePath").getByText("new/copy.gd").waitFor();
  assert.match(readFileSync(join(repo, "new/copy.gd"), "utf8"), /# unsaved/);
  await browse.click();
  const folder = files.locator('.treeLabel[title="new"]');
  await folder.waitFor();
  if ((await folder.locator("..").getAttribute("aria-expanded")) !== "true")
    await folder.click();
  await files.locator('.treeLabel[title="new/copy.gd"]').waitFor();
  await snap("editor-tree");
  await folder.dragTo(p.locator(".composer textarea").first());
  await p
    .locator(".composer .draftFile")
    .getByText("new/", { exact: true })
    .waitFor();
  await files
    .locator('.treeLabel[title="new/copy.gd"]')
    .dragTo(p.locator(".composer textarea").first());
  await p
    .locator(".composer .draftFile")
    .getByText("copy.gd", { exact: true })
    .waitFor();
  await search.click();
  await p.getByLabel("Search file contents").fill("changed by peer");
  await p.locator(".sourceList button").getByText("changed by peer").waitFor();
  await browse.click();
  writeFileSync(file, "changed by user");
  await search.click();
  await p.getByText("0 matching lines", { exact: true }).waitFor();
  await source.focus();
  await p.keyboard.press("Control+Home");
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowRight");
  await p.locator(".sourceStatus").filter({ hasText: "Ln 1, Col 4" }).waitFor();
  const order = await p
    .locator(".sourceTabs button:first-child")
    .allTextContents();
  const next = await restart();
  if (!(await next.locator(".fileEditor").count())) await btn("Files");
  await next.getByLabel("Edit new/copy.gd").waitFor();
  assert.deepEqual(
    await next.locator(".sourceTabs button:first-child").allTextContents(),
    order,
  );
  await next.locator(".sourceTabs [title='card-asd.gd'] i").waitFor();
  await next.locator(".sourceEditor .cm-content").focus();
  await next.keyboard.press("ArrowRight");
  await next
    .locator(".sourceStatus")
    .filter({ hasText: "Ln 1, Col 5" })
    .waitFor();
  await next.locator(".sourceTabs [title='card-asd.gd']").click();
  await next
    .locator(".sourceEditor .cm-content")
    .getByText("# unsaved")
    .waitFor();
  console.log(
    "Restart retained file order, active tab, cursor and unsaved draft markers",
  );
  console.log(
    "WebView folder drag, file drag, cached search and external invalidation passed",
  );
  console.log(
    "WebView editor shortcuts, Git file search, draft recovery, save guard and create passed",
  );
});
