import { addFromBranch, desktop } from "./harness.mjs";
import { join } from "node:path";
import { existsSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
await desktop("lifecycle", async ({ p, git, tmp, btn, label, title, snap }) => {
  p.setDefaultTimeout(25000);
  const side = join(tmp, "Second kitchen"),
    spare = join(tmp, "Spare");
  git("worktree", "add", "-b", "kitchen", side);
  git("worktree", "add", "-b", "spare", spare);
  const cache = join(side, ".godot", "imported");
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, "fixture.txt"), "test cache");
  writeFileSync(join(side, ".gitignore"), ".godot/");
  await title("Refresh");
  const kitchen = p.locator(".branchrow").filter({ hasText: "kitchen" });
  const action = async (name) => {
    await kitchen.click({ button: "right" });
    await p.getByRole("menuitem", { name, exact: true }).click();
  };
  await addFromBranch(p, "kitchen");
  await p.keyboard.press("Control+1");
  await p.keyboard.press("Control+2");
  await p.locator(".branchrow.here").filter({ hasText: "kitchen" }).waitFor();
  await p.keyboard.down("Control");
  await p.keyboard.press("Tab");
  await p.locator(".workspaceSwitch").waitFor();
  await snap("workspace-quick");
  await p.keyboard.up("Control");
  await p.locator(".branchrow.here").filter({ hasText: "main" }).waitFor();
  await kitchen.click();
  await label("Message").fill("Write fixture handoff");
  await title("Send");
  await p.locator("article").filter({ hasText: "All done." }).waitFor();
  await action("Revision notes");
  const note = label("Handoff note");
  assert.match(await note.inputValue(), /Check touch controls/);
  await note.fill("Please test with two players.");
  await btn("Generate with Codex");
  await p.keyboard.press("Escape");
  await p.getByTitle("Stop", { exact: true }).first().waitFor();
  await label("Message").fill("Queue fixture queued");
  await label("Message").press("Enter");
  await p.locator(".messageQueue").waitFor();
  await p
    .locator("article")
    .filter({ hasText: "Queued turn complete." })
    .waitFor();
  await action("Revision notes");
  assert.equal(await note.inputValue(), "Please test with two players.");
  await p.getByText("Review generated summary").click();
  await p
    .locator(".handoffDraft")
    .getByText("Test the updated kitchen controls.")
    .waitFor();
  await btn("Replace note");
  await btn("Cancel");
  assert.equal(await note.inputValue(), "Please test with two players.");
  await snap("workspace-handoff");
  await btn("Add to chat");
  await p.locator(".composer .draftFile").first().waitFor();
  await btn("Files");
  const files = p.locator(".fileEditor");
  await files
    .getByRole("treeitem")
    .filter({ hasText: "card-asd.gd" })
    .first()
    .click();
  const editor = p.locator(".sourceEditor .cm-content");
  await editor.click();
  await p.keyboard.press("Control+End");
  await p.keyboard.type("unsaved line");
  await p.keyboard.press("Control+1");
  await p.locator(".branchrow.here").filter({ hasText: "main" }).waitFor();
  await p.keyboard.press("Control+2");
  await editor.filter({ hasText: "unsaved line" }).waitFor();
  await action("Suspend workspace...");
  await btn("Continue");
  await p.getByText("Suspended workspaces").waitFor();
  assert(!existsSync(side));
  await p.waitForTimeout(500);
  await p.reload();
  await p.getByText("Suspended workspaces").click();
  await btn("Resume");
  await editor.filter({ hasText: "unsaved line" }).waitFor();
  assert.equal(readFileSync(join(cache, "fixture.txt"), "utf8"), "test cache");
  await action("Revision notes");
  assert.equal(await note.inputValue(), "Please test with two players.");
  await p.keyboard.press("Escape");
  await p.keyboard.press("Control+1");
  await title("Workspace storage");
  await p.getByText(".godot/imported", { exact: true }).waitFor();
  await snap("workspace-storage");
  await btn("Recycle");
  await btn("Continue");
  await p.getByText(/Moved to trash/).waitFor();
  assert(!existsSync(cache));

  await p
    .locator(".workspaceDisk section")
    .filter({ hasText: "spare" })
    .getByRole("checkbox")
    .check();
  await btn("Close selected (1)");
  await btn("Continue");
  await p.getByText("Closed spare", { exact: true }).waitFor();
  assert(!existsSync(spare));
  console.log(
    "Quick switch, handoff generation, draft recovery, storage and batch close passed",
  );
});
