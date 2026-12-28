import { desktop } from "./harness.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
await desktop("editor-native", async ({ p, btn, repo, snap }) => {
  const source = p.locator(".sourceEditor .cm-content");
  await p.keyboard.press("Control+Shift+f");
  await p.getByLabel("Search file contents").fill("speed");
  await p
    .locator(".sourceList button")
    .filter({ hasText: "card-asd.gd" })
    .click();
  await source.getByText("var", { exact: true }).waitFor();
  await snap("editor-search");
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
  console.log(
    "WebView editor shortcuts, Git file search, draft recovery, save guard and create passed",
  );
});
