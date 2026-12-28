import { desktop } from "./harness.mjs";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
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
  await kitchen.waitFor();
  await action("Pin workspace");
  await kitchen.click();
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
  console.log("Workspace cleanup, restore, drafts and files passed");
});
