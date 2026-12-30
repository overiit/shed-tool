import { copyFileSync } from "node:fs";
import { desktop, moreTools } from "./harness.mjs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
await desktop(
  "project-flow",
  async ({ p, repo, tmp, git, title, btn, label, snap }) => {
    const origin = join(tmp, "origin.git");
    execFileSync("git", ["clone", "--bare", repo, origin]);
    git("remote", "add", "origin", origin);
    const action = async (name) =>
      p.locator(".gitPair>button").first().filter({ hasText: name }).waitFor();
    const submit = async () => {
      await p.locator("dialog button.primary").last().click();
      await p.locator("dialog[open]").waitFor({ state: "detached" });
    };
    await title("Refresh");
    await title("Project actions");
    await btn("Set up playtest");
    await p.getByText("Godot not found").waitFor();
    await p.keyboard.press("Escape");
    await btn("Commit");
    await label("Commit message").fill("Increase speed");
    await submit();
    await action("Push");
    await btn("Push");
    await submit();
    await action("History");
    await p.locator(".gitEvent").filter({ hasText: "Pushed main" }).waitFor();
    await title("Commit history");
    await p.locator(".scHistory").getByText("Increase speed").first().waitFor();
    await label("Filter commits").fill("Increase");
    await p.locator(".scHistory button").nth(1).waitFor({ state: "detached" });
    assert.equal(await p.locator(".scHistory button").count(), 1);
    await label("Filter commits").fill("");
    await p.locator(".scHistory button").nth(1).waitFor();
    await snap("recent-commits");
    copyFileSync(join(tmp, "bin", "codex.exe"), join(tmp, "bin", "gh.exe"));
    git("worktree", "add", "-b", "table", join(tmp, "Table"));
    await title("Refresh");
    await p.locator("aside .branchrow").filter({ hasText: "table" }).click();
    await action("Push");
    await btn("Push");
    await submit();
    await action("Create PR");
    await btn("Create PR");
    await label("Pull request title").fill("Add table");
    await submit();
    await action("Merge PR");
    const peer = join(tmp, "peer");
    execFileSync("git", ["clone", origin, peer]);
    git(
      "-C",
      peer,
      "-c",
      "user.name=Peer",
      "-c",
      "user.email=peer@example.test",
      "commit",
      "--allow-empty",
      "-m",
      "Merge table",
    );
    git("-C", peer, "push");
    await btn("Merge PR");
    await p.locator("dialog input[name=pr]").first().check();
    await submit();
    await action("View main");
    await p
      .locator(".branchrow.here")
      .getByText(/Merged/)
      .waitFor();
    await btn("Chat");
    await p
      .locator(".gitEvent")
      .filter({ hasText: "Merged PR #42 into main" })
      .waitFor();
    await p
      .locator(".gitEvent")
      .filter({ hasText: "Updated main from origin" })
      .waitFor();
    assert.equal(git("log", "-1", "--format=%s").trim(), "Merge table");
    assert.equal(
      git("-C", join(tmp, "Table"), "log", "-1", "--format=%s").trim(),
      "Increase speed",
    );
    await btn("View main");
    await p.locator(".top strong").getByText("main").waitFor();
    await moreTools(p);
    await title("More creation options");
    await btn("New task");
    await label("Title").fill("Improve the start menu");
    await snap("new-task");
    await btn("Save");
    await title("Task actions for Improve the start menu");
    await btn("Remove task");
    await btn("Continue");
    await p.locator(".boardItem").waitFor({ state: "detached" });
    await title("Switch project");
    await p.locator(".projectMenu").getByText("More projects").click();
    await title("Remove Demo kitchen from Shed");
    await btn("Continue");
    await label("Project folder").waitFor();
    assert.equal(git("log", "-1", "--format=%s").trim(), "Merge table");
    assert.equal(await p.evaluate(() => localStorage.getItem("last")), null);
    console.log(
      "Setup, commit, push, merged PR navigation, history, task shortcut and non-destructive removal passed",
    );
  },
);
