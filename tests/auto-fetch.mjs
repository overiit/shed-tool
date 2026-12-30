import { desktop } from "./harness.mjs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
await desktop("auto-fetch", async ({ p, git, title, btn, repo, tmp, snap }) => {
  const remote = join(tmp, "upstream.git");
  const head = git("rev-parse", "HEAD").trim();
  git("branch", "-m", "master");
  execFileSync("git", ["clone", "--bare", repo, remote]);
  git("remote", "add", "origin", remote);
  git("config", "branch.master.remote", "origin");
  git("config", "branch.master.merge", "refs/heads/master");
  const other = join(tmp, "other");
  execFileSync("git", ["clone", remote, other]);
  const peer = (...args) => git("-C", other, ...args);
  peer("config", "user.email", "peer@example.test");
  peer("config", "user.name", "Peer");
  peer("commit", "--allow-empty", "-m", "Release new level");
  peer("push");
  await title("Refresh");
  await p.getByText(/origin\/master has 1 newer commit/).waitFor();
  await btn("View history");
  await p
    .locator(".scHistory")
    .getByText("Release new level")
    .first()
    .waitFor();
  assert.equal(git("rev-parse", "HEAD").trim(), head);
  assert.match(git("status", "--short"), /card-asd.gd/);
  await snap("incoming-history");
  git("restore", "--", "card-asd.gd");
  await btn("Chat");
  await p.reload();
  await p
    .locator(".gitEvent")
    .filter({ hasText: "Updated master from origin" })
    .waitFor();
  assert.equal(
    git("rev-parse", "HEAD").trim(),
    peer("rev-parse", "HEAD").trim(),
  );
  console.log(
    "Background fetch showed online master without touching local edits",
  );
});
