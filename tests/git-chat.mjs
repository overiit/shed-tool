import { desktop } from "./harness.mjs";
import { join } from "node:path";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
await desktop("git-chat", async ({ p, label, title, btn, repo, git, snap }) => {
  git("add", "card-asd.gd");
  await label("Message").fill("Make turn commit");
  await title("Send");
  const row = p.locator(".gitEvent").filter({ hasText: "Committed Add level" });
  await row.waitFor();
  assert.equal(git("diff", "--cached", "--name-only").trim(), "card-asd.gd");
  assert.equal(git("log", "-1", "--format=%s").trim(), "Add level");
  assert.equal(
    git("show", "--format=", "--name-only", "HEAD").trim(),
    "level.gd",
  );
  assert.equal(await p.getByText("Checkpoints", { exact: true }).count(), 0);
  await snap("turn-commit");
  await row.getByTitle("View commit").click();
  await p.locator(".scHistory").getByText("Add level").first().waitFor();
  await btn("Chat");
  unlinkSync(join(repo, "concept.png"));
  writeFileSync(join(repo, "level.gd"), "var floor = 2\n");
  git("add", "level.gd");
  git("commit", "-m", "Second level");
  await title("Refresh");
  await p.locator(".gitPair").getByText("History", { exact: true }).waitFor();
  await row.getByText("Restore").click();
  await btn("Continue");
  await p.locator(".gitEvent").filter({ hasText: "Restored" }).waitFor();
  assert.equal(
    readFileSync(join(repo, "level.gd"), "utf8").trim(),
    "var floor = 1",
  );
  assert.equal(git("log", "-1", "--format=%s", "HEAD^").trim(), "Second level");
  console.log(
    "Turn commit, staged isolation, media exclusion and restore passed",
  );
});
