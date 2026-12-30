import { desktop, moreTools } from "./harness.mjs";
import { unlinkSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

await desktop("folder", async ({ p, btn, title, label, repo, tmp, git }) => {
  const folder = join(repo, "uncommitted");
  mkdirSync(folder);
  const old = join(folder, "old.txt");
  writeFileSync(old, "saffron");
  git("add", "uncommitted/old.txt");
  git("commit", "-m", "Add ingredient");
  unlinkSync(old);
  writeFileSync(join(folder, "soup.txt"), "lemon");
  await p.reload();
  await moreTools(p);
  await btn("New workspace");
  await label("Workspace prompt").fill("Read @uncommitted");
  await p.locator(".refMenu [role=option]").first().click();
  await p.locator(".composer .draftFile").getByText("uncommitted/").waitFor();
  await btn("Start in new workspace");
  await p.getByText(/Deleted files omitted: 1/).waitFor();
  await btn("Cancel");
  assert.equal(
    git("worktree", "list", "--porcelain").match(/^worktree /gm).length,
    1,
  );
  await btn("Start in new workspace");
  await btn("Continue");
  await p
    .getByText("Kitchen geometry inspected.", { exact: false })
    .first()
    .waitFor();
  assert(
    readFileSync(join(tmp, "input-1"), "utf8").includes("uncommitted/soup.txt"),
  );
  await title("Stop");
  await p.getByText("interrupted", { exact: true }).first().waitFor();
  console.log("New workspace folder snapshot and cancel passed");
});
