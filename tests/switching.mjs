import { addFromBranch, desktop } from "./harness.mjs";
import { join } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import assert from "node:assert/strict";

await desktop("switching", async ({ p, git, tmp, btn, label, title, snap }) => {
  const folder = join(tmp, "Second kitchen");
  git("worktree", "add", "-b", "kitchen", folder);
  const draft = join(folder, "recipe.txt");
  writeFileSync(draft, "uncommitted");
  await title("Refresh");
  const row = (name) => p.locator(".branchrow").filter({ hasText: name });
  const main = row("main"),
    kitchen = row("kitchen");
  const action = async (name) => {
    await kitchen.click({ button: "right" });
    await p.getByRole("menuitem", { name, exact: true }).click();
  };
  await addFromBranch(p, "kitchen");
  await p.keyboard.press("Control+1");
  await action("Pin workspace");
  await kitchen.click();
  await label("Message").fill("Queue fixture queued");
  await title("Send");
  const reply = p
    .locator("article")
    .filter({ hasText: "Queued turn complete." });
  await reply.waitFor({ timeout: 30000 });
  const palette = join(tmp, "palette");
  mkdirSync(palette);
  writeFileSync(join(palette, "spice.txt"), "cinnamon");
  await title("Attach files");
  await btn("From repository");
  await p.locator(".repoPicker input[type=file]").setInputFiles(palette);
  await p.getByText("Imports (1)").waitFor();
  await title("Close picker");
  await label("Message").fill("Try @dish");
  await p.locator(".refMenu [role=option]").first().click();
  await p.locator(".composer .draftFile").getByText("dish.png").waitFor();
  await label("Message").fill("saved kitchen draft");
  await p.getByText("Checking Git...").waitFor({ state: "hidden" });
  await main.click();
  await label("Message").fill("main draft");
  await kitchen.click();
  assert.equal(await label("Message").inputValue(), "saved kitchen draft");
  await action("Hide workspace");
  await kitchen.waitFor({ state: "hidden" });
  assert.equal(await label("Message").inputValue(), "main draft");
  await p.getByText("Hidden workspaces").click();
  await kitchen.click();
  await action("Archive workspace");
  await kitchen.waitFor({ state: "hidden" });
  await p.waitForTimeout(500);
  await p.reload();
  await p.getByText("Archived workspaces").click();
  await btn("Restore");
  await kitchen.click();
  assert.equal(await label("Message").inputValue(), "saved kitchen draft");
  assert.equal(readFileSync(draft, "utf8"), "uncommitted");
  assert.equal(await p.locator(".opening").count(), 0);
  await snap("switching");
  await action("Close workspace...");
  const dialog = p.getByRole("dialog", { name: "Close workspace?" });
  await dialog.getByText(/recipe.txt/).waitFor();
  assert.equal(readFileSync(draft, "utf8"), "uncommitted");
  await snap("close-blocked");
  unlinkSync(draft);
  await btn("Check again");
  const confirm = dialog.getByRole("button", {
    name: "Close workspace",
    exact: true,
  });
  await p.getByText("Only committed files", { exact: false }).waitFor();
  writeFileSync(draft, "late change");
  await confirm.click();
  await dialog.getByText(/recipe.txt/).waitFor();
  assert.equal(readFileSync(draft, "utf8"), "late change");
  unlinkSync(draft);
  await btn("Check again");
  await confirm.click();
  await p
    .locator(".sidebtn")
    .filter({ hasText: "Closed workspaces" })
    .waitFor();
  assert(!existsSync(folder));
  assert.equal(git("rev-parse", "kitchen"), git("rev-parse", "main"));
  assert.equal(await label("Message").inputValue(), "main draft");
  await p.waitForTimeout(500);
  await p.reload();
  await p.locator(".sidebtn").filter({ hasText: "Closed workspaces" }).click();
  await btn("Reopen");
  await kitchen.waitFor();
  assert.equal(await label("Message").inputValue(), "saved kitchen draft");
  await reply.waitFor();
  await p
    .locator(".composer .draftFile img")
    .first()
    .evaluate((img) => img.decode());
  await title("Attach files");
  await btn("From repository");
  await p.getByText("Imports (1)").waitFor();
  await title("Close picker");
  assert.match(git("worktree", "list"), /\[kitchen\]/);
  console.log(
    "Workspace cleanup, restore, drafts, dirty guards and reopening passed",
  );
});
