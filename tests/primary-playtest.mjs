import { desktop } from "./harness.mjs";
import { join } from "node:path";
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

await desktop(
  "playtest",
  async ({ p, git, repo, tmp, btn, title, label, snap }) => {
    const origin = join(tmp, "team");
    const previews = () =>
      readdirSync(tmp).filter((n) => n.startsWith("shed-preview-"));
    writeFileSync(
      join(repo, "project.godot"),
      `config_version=5
[application]
config/name="Shed primary check"
run/main_scene="res://test.tscn"
[display]
window/size/viewport_width=320
window/size/viewport_height=240
[rendering]
renderer/rendering_method="gl_compatibility"
`,
    );
    writeFileSync(
      join(repo, "test.tscn"),
      `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://test.gd" id="1"]

[node name="Launch" type="Node"]
script = ExtResource("1")
`,
    );
    writeFileSync(
      join(repo, "test.gd"),
      `extends Node

func _ready():
    var profile = FileAccess.open("res://profile.txt", FileAccess.WRITE)
    profile.store_string(ProjectSettings.globalize_path("user://"))
    profile.close()
    var check = FileAccess.open("res://launched.txt", FileAccess.WRITE)
    check.store_string(str(OS.get_process_id()))
    check.close()
`,
    );
    writeFileSync(join(repo, "version.txt"), "PRIMARY-COMMITTED");
    writeFileSync(
      join(repo, "test-lighting.cmd"),
      "@echo off\r\ntype version.txt\r\nping -n 40 127.0.0.1 >nul\r\n",
    );
    git("add", ".");
    git(
      "update-index",
      "--add",
      "--cacheinfo",
      "100644",
      git("rev-parse", ":project.godot").trim(),
      "addons/demo/project.godot",
    );
    git("commit", "-m", "Light the kitchen at dusk");
    const head = git("rev-parse", "HEAD");
    git("clone", "--quiet", ".", origin);
    git("remote", "add", "origin", origin);
    git("config", "branch.main.remote", "origin");
    git("config", "branch.main.merge", "refs/heads/main");
    writeFileSync(join(origin, "version.txt"), "PEER-COMMITTED");
    git("-C", origin, "add", "version.txt");
    git(
      "-C",
      origin,
      "-c",
      "user.name=Peer",
      "-c",
      "user.email=peer@example.test",
      "commit",
      "-m",
      "Adjust the window reflections",
    );
    writeFileSync(join(repo, "version.txt"), "PRIMARY-EDIT");
    await title("Refresh");
    await delay(1100);
    await btn("New workspace");
    await label("Workspace prompt").fill("Test lighting");
    await btn("Create empty workspace");
    const active = p.locator(".top strong").getByText("test-lighting").first();
    await active.waitFor();
    const work = git("worktree", "list", "--porcelain")
      .split("worktree ")[2]
      .split("\n")[0]
      .trim();
    writeFileSync(join(work, "version.txt"), "WORK-EDIT");
    const open = async () => {
      await title("Project actions");
      await btn("Test primary version");
      await p.getByText("Light the kitchen at dusk").first().waitFor();
    };
    await open();
    await btn("Check engine");
    await btn("Continue");
    await p
      .locator(".primaryTest")
      .getByText(/Godot 4\..*export template/i)
      .waitFor();
    if (!(await p.locator(".primaryTest").innerText()).includes("Users"))
      await snap("primary-local");
    await btn("Check for updates");
    await p
      .getByRole("dialog", { name: "Confirm action" })
      .getByText("Cancel")
      .click();
    assert.equal(git("branch", "-r").trim(), "");
    await btn("Check for updates");
    await btn("Continue");
    await p.getByText("Adjust the window reflections").waitFor();
    await p.getByText("Adjust the window reflections").click();
    const project = p.locator(".primaryTest select").last();
    assert.equal(await project.inputValue(), ".");
    await project.selectOption("addons/demo");
    assert.equal(await project.inputValue(), "addons/demo");
    await p.locator(".primaryTest select").first().selectOption("custom");
    await p.locator(".primaryTest textarea").fill("test-lighting.cmd");
    await snap("primary-preview");
    await btn("Test version");
    await p
      .getByRole("dialog", { name: "Confirm action" })
      .getByText("Cancel")
      .click();
    assert.equal(previews().length, 0);
    await p
      .locator(".primaryTest textarea")
      .fill('echo Unexpected > "%TEMP%\\cancelled.txt"');
    await btn("Test version");
    await btn("Continue");
    await p
      .locator(".xterm-rows:visible")
      .getByText(/Preparing a temporary/)
      .first()
      .waitFor();
    await title("End session");
    await delay(500);
    for (let n = 0; n < 60 && previews().length; n++) await delay(150);
    assert.ok(!existsSync(join(tmp, "cancelled.txt")));
    assert.equal(previews().length, 0);
    await open();
    await p.getByText("Adjust the window reflections").click();
    await p.locator(".primaryTest select").first().selectOption("custom");
    await p.locator(".primaryTest textarea").fill("test-lighting.cmd");
    await btn("Test version");
    await btn("Continue");
    await p
      .locator(".xterm-rows:visible")
      .getByText(/PEER-COMMITTED/)
      .first()
      .waitFor();
    await btn("Back to workspace");
    await active.waitFor();
    await title("Project actions");
    await btn("Show primary test");
    const stop = async () => {
      await p.locator(".terminalPanel .stopRun").click();
      const profiles = () =>
        readdirSync(tmp).filter((n) => n.startsWith("shed-godot-"));
      for (let n = 0; n < 60 && (previews().length || profiles().length); n++)
        await delay(150);
      assert.deepEqual(previews(), []);
      assert.deepEqual(profiles(), []);
      await btn("Back to workspace");
    };
    await stop();
    await open();
    await p.locator(".primaryTest summary").click();
    await p
      .locator(".primaryTest textarea")
      .fill("Set-Content prepared.txt Ready");
    await btn("Test version");
    await btn("Continue");
    const mark = () => join(tmp, previews()[0] || "", "files", "launched.txt");
    for (let n = 0; n < 100 && !existsSync(mark()); n++) await delay(200);
    assert.match(
      readFileSync(join(mark(), "..", "profile.txt"), "utf8"),
      /shed-godot-/,
    );
    const pid = Number(readFileSync(mark(), "utf8"));
    assert.ok(pid > 1);
    process.kill(pid, 0);
    assert.ok(existsSync(join(tmp, previews()[0], "files", "prepared.txt")));
    assert.ok(!existsSync(join(repo, "prepared.txt")));
    assert.ok(!existsSync(join(work, "prepared.txt")));
    assert.equal(
      readFileSync(join(tmp, previews()[0], "files", "version.txt"), "utf8"),
      "PRIMARY-COMMITTED",
    );
    await stop();
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    await open();
    await p
      .getByRole("checkbox", { name: "Use temporary Godot saves" })
      .uncheck();
    await btn("Test version");
    await btn("Continue");
    for (let n = 0; n < 100 && !existsSync(mark()); n++) await delay(200);
    assert.doesNotMatch(
      readFileSync(join(mark(), "..", "profile.txt"), "utf8"),
      /shed-godot-/,
    );
    await stop();
    assert.equal(
      readFileSync(join(repo, "version.txt"), "utf8"),
      "PRIMARY-EDIT",
    );
    assert.equal(readFileSync(join(work, "version.txt"), "utf8"), "WORK-EDIT");
    assert.equal(git("rev-parse", "HEAD"), head);
    assert.equal(
      git("worktree", "list", "--porcelain").split("worktree ").length,
      3,
    );
    await open();
    await btn("Open primary workspace");
    await p.locator(".top strong").getByText("main").first().waitFor();
    await title("Back");
    await active.waitFor();
    console.log(
      "Primary update, review, temporary command, Godot, stop and return passed",
    );
  },
);
