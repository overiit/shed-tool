import { desktop } from "./harness.mjs";
import { readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

async function reply({ p, title, label }, text) {
  await label("Message").fill(text);
  await title("Send");
  await p.locator(".feed article:last-of-type .playCurrent").waitFor();
  assert.equal(await p.locator(".playCurrent").count(), 1);
}

await desktop("current-version", async (app) => {
  const { p, repo, title, btn, label, snap } = app;
  rmSync(join(repo, "project.godot"));
  await title("Refresh");
  await delay(1100);
  await reply(app, "Suggest kitchen commands");
  await btn("Review action: Test kitchen");
  await p.locator(".shortcutField select").selectOption("run");
  await snap("current-review");
  await p.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("shed.play.")) {
        Storage.prototype.setItem = setItem;
        throw new DOMException("Test quota", "QuotaExceededError");
      }
      return setItem.call(this, key, value);
    };
  });
  await btn("Save shortcut");
  await p.getByRole("alert").filter({ hasText: "Action saved." }).waitFor();
  await btn("Save shortcut");
  assert.equal(await p.locator(".terminalPanel").count(), 0);
  await title("Project actions");
  assert.equal(
    await p
      .locator(".launchList:visible")
      .getByText(/Test kitchen/)
      .count(),
    1,
  );
  await p.keyboard.press("Escape");
  await btn("Run current version");
  await p
    .locator(".xterm-rows:visible")
    .getByText(/127.0.0.1/)
    .first()
    .waitFor();
  await btn("Hide");
  await p
    .locator(".playCurrent")
    .getByRole("button", { name: "Stop", exact: true })
    .click();
  await p
    .locator(".playCurrent")
    .getByText(/^Stopped/)
    .waitFor();
  await reply(app, "Suggest kitchen commands again");
  await p
    .locator(".top .launch")
    .getByText("Actions", { exact: true })
    .waitFor();
  assert.equal(
    await p.locator(".top .launch").getByText("Run", { exact: true }).count(),
    0,
  );
  await p.locator(".workspaceShortcuts").getByTitle("Open in editor").waitFor();
  const feed = p.locator(".feed");
  await feed.evaluate((el) => (el.scrollTop = 0));
  await p
    .locator(".top .launch")
    .getByRole("button", { name: "Run", exact: true })
    .waitFor();
  const run = p
    .locator(".top .launch")
    .getByRole("button", { name: "Run", exact: true });
  await run.focus();
  await feed.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await delay(250);
  assert(await run.evaluate((el) => el === document.activeElement));
  await label("Message").focus();
  await p
    .locator(".top .launch")
    .getByText("Actions", { exact: true })
    .waitFor();
  await snap("current-software");
  await title("Run and build options");
  await btn("Set up tests");
  await btn("Enter a command");
  await label("Action name").fill("Test project");
  await label("Shell command").fill("git status --short");
  await btn("Save shortcut");
  await btn("Run current version");
  await btn("Hide");
  await btn("Test");
  const inline = p.locator(".playCurrent");
  await inline.getByText("Tests passed").waitFor();
  await btn("Hide");
  await inline.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await title("Run and build options");
  await p
    .locator(".launchList:visible")
    .getByText("Build app", { exact: false })
    .first()
    .click();
  await btn("Enter a command");
  await label("Action name").fill("Release");
  await label("Shell command").fill(
    "echo shipped > ready.txt && echo Checking release assets && echo SAMPLE_TOKEN=sensitive-example && echo " +
      " ".repeat(120) +
      "DB_PASS=sensitive-example && echo SyntaxError: Unexpected token && echo Missing kitchen texture && exit 2",
  );
  await btn("Save shortcut");
  assert(!existsSync(join(repo, "ready.txt")));
  await title("Run and build options");
  await p
    .locator(".launchList:visible")
    .getByText("Build app", { exact: false })
    .first()
    .click();
  await inline.getByText("Build failed").waitFor();
  await btn("Hide");
  await snap("test-and-build");
  const before = await p.locator(".feed article").count();
  await title("Review run report");
  const summary = await label("Run report text").inputValue();
  assert.match(summary, /Release[\s\S]*Branch: main[\s\S]*Exit code: 2/);
  assert.equal(await p.getByLabel("Output to include").count(), 0);
  await p.getByLabel("Include recent output").check();
  await snap("run-report");
  await btn("Cancel");
  assert.equal(await p.locator(".composer .draftFile").count(), 0);
  await inline.getByText("Build failed").click();
  await p
    .locator(".terminalPanel:visible")
    .getByTitle("Review this run")
    .click();
  await p.getByLabel("Include recent output").check();
  const output = label("Output to include");
  assert.match(await output.inputValue(), /Missing kitchen texture/);
  assert.match(await output.inputValue(), /SyntaxError: Unexpected token/);
  assert.doesNotMatch(
    await output.inputValue(),
    /sensitive-example|SAMPLE_TOKEN|AppData/,
  );
  await output.fill("Missing kitchen texture");
  await btn("Attach to chat");
  const file = p.locator(".composer .draftFile").getByText(/run-report-.*txt/);
  await file.waitFor();
  assert.equal(await p.locator(".feed article").count(), before);
  await file.click();
  await p
    .locator("dialog")
    .getByText(/Missing kitchen texture/)
    .first()
    .waitFor();
  assert.doesNotMatch(
    await p.locator("dialog[open]").last().innerText(),
    /Checking release assets/,
  );
  await p.keyboard.press("Escape");
  await p
    .locator(".composer .draftFile")
    .getByTitle(/Remove run-report-/)
    .click();
  await feed.evaluate((el) => (el.scrollTop = 0));
  const stop = p
    .locator(".top .launch")
    .getByRole("button", { name: "Stop", exact: true });
  await stop.hover();
  await feed.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await delay(250);
  await stop.click();
  await p.mouse.move(1, 1);
  await label("Message").focus();
  await inline.getByText(/^Stopped/).waitFor();
  await inline.getByText("Tests passed").click();
  assert.equal(readFileSync(join(repo, "ready.txt"), "utf8").trim(), "shipped");
  await btn("Hide");
  await title("Run and build options");
  await btn("Review test command");
  await label("Shell command").fill("ping -n 40 127.0.0.1");
  await btn("Save shortcut");
  await btn("Test");
  await p
    .locator(".xterm-rows:visible")
    .getByText(/127.0.0.1/)
    .first()
    .waitFor();
  await btn("Hide");
  await title("Run and build options");
  await btn("Review test command");
  await label("Shell command").fill("exit 4");
  await btn("Save shortcut");
  await inline.getByText("Stop tests").waitFor();
  await label("Message").fill("Inspect the kitchen again");
  await title("Send");
  await p.getByTitle("Send", { exact: true }).waitFor();
  await inline.getByText("Stop tests").click();
  await inline.getByText("Tests: stopped").waitFor();
  await btn("Test");
  await inline.getByText("Tests failed").waitFor();
  await btn("Hide");
  await title("Run and build options");
  await btn("Open in terminal");
  await p.locator(".terminalTabs:visible").getByText(/Shell/).waitFor();
  assert.equal(
    await p
      .locator(".terminalPanel:visible")
      .getByTitle("Review this run")
      .count(),
    0,
  );
  console.log(
    "Newest reply only, explicit command approval, run, stop, build, workspace terminal passed",
  );
});

await desktop("playtest", async (app) => {
  const { p, repo, title, btn, label, snap } = app;
  writeFileSync(
    join(repo, "project.godot"),
    `config_version=5
[application]
config/name="Shed launch check"
config/features=PackedStringArray("4.0")
run/main_scene="res://launch.tscn"
[display]
window/size/viewport_width=320
window/size/viewport_height=240
[rendering]
renderer/rendering_method="gl_compatibility"
`,
  );
  writeFileSync(
    join(repo, "launch.tscn"),
    `[gd_scene load_steps=2 format=3]
[ext_resource type="Script" path="res://launch.gd" id="1"]
[node name="Launch" type="Node"]
script = ExtResource("1")
`,
  );
  writeFileSync(
    join(repo, "launch.gd"),
    `extends Node
func _ready():
    var profile = FileAccess.open("res://profile.txt", FileAccess.WRITE)
    profile.store_string(ProjectSettings.globalize_path("user://"))
    profile.close()
    var check = FileAccess.open("res://played.txt", FileAccess.WRITE)
    check.store_string(str(OS.get_process_id()) if FileAccess.file_exists("res://built.txt") else "0")
    check.close()
`,
  );
  await reply(app, "Check the shared image");
  await title("Run and build options");
  await p
    .locator(".launchList:visible")
    .getByText("Build before playing", { exact: false })
    .click();
  await btn("Enter a command");
  await label("Action name").fill("Prepare game");
  await label("Shell command").fill("exit 9");
  await btn("Save shortcut");
  await p.locator(".playCurrent").getByText("Build and play").click();
  await p.locator(".playCurrent").getByText("View error").waitFor();
  assert(!existsSync(join(repo, "played.txt")));
  await btn("Hide");
  await title("Run and build options");
  await btn("Review run command");
  await label("Shell command").fill("echo ready > built.txt");
  await btn("Save shortcut");
  await title("Run and build options");
  await p
    .locator(".launchList:visible")
    .getByText("Build full game", { exact: false })
    .click();
  await btn("Enter a command");
  await label("Action name").fill("Package game");
  await label("Shell command").fill("ping -n 20 127.0.0.1");
  await btn("Save shortcut");
  await title("Run and build options");
  await p
    .locator(".launchList:visible")
    .getByText("Build full game", { exact: false })
    .click();
  await p
    .locator(".xterm-rows:visible")
    .getByText(/127.0.0.1/)
    .first()
    .waitFor();
  assert.equal(
    await p.locator(".playCurrent").getByText("Build and play").isDisabled(),
    true,
  );
  await btn("Stop");
  await p.locator(".playCurrent").getByText("Build: stopped").waitFor();
  await btn("Hide");
  const project = join(repo, "project.godot");
  const config = readFileSync(project, "utf8");
  writeFileSync(project, config.replace('"4.0"', '"99.8"'));
  await p.locator(".playCurrent").getByText("Build and play").click();
  await p.locator(".playCurrent").getByText("Retry playtest").waitFor();
  rmSync(join(repo, "built.txt"));
  writeFileSync(project, config);
  await btn("Hide");
  await p.locator(".playCurrent").getByText("Retry playtest").click();

  const mark = join(repo, "played.txt");
  let pid = 0;
  for (let i = 0; i < 100 && pid <= 1; i++) {
    await delay(150);
    if (existsSync(mark)) pid = Number(readFileSync(mark, "utf8"));
  }
  assert.ok(pid > 1);
  await btn("Hide");
  await p.locator(".workspaceShortcuts").getByTitle("Open in Godot").waitFor();
  await p
    .locator(".top .launch")
    .getByText("Actions", { exact: true })
    .waitFor();
  assert.equal(
    await p.getByRole("button", { name: "Stop playtest", exact: true }).count(),
    1,
  );
  await snap("current-game");
  await p
    .locator(".playCurrent")
    .getByRole("button", { name: "Stop playtest" })
    .click();
  await p
    .locator(".playCurrent")
    .getByText(/^Stopped/)
    .waitFor();
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  await title("Review run report");
  assert.match(
    await label("Run report text").inputValue(),
    /Playtest[\s\S]*Stopped/,
  );
  await snap("game-report");
  await btn("Cancel");
  await p.evaluate(() => {
    const key = Object.keys(localStorage).find((name) =>
      name.startsWith("shed.play."),
    );
    const saved = JSON.parse(localStorage.getItem(key));
    saved.prepare.id = "removed-by-peer";
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await title("Refresh");
  await p.locator(".playCurrent").getByText("Review shortcut").click();
  await p.getByText("Your shortcut changed", { exact: false }).waitFor();
  await btn("Remove unavailable shortcut");
  await p.locator(".playCurrent").getByText("Play current version").waitFor();
  const profile = join(repo, "profile.txt");
  assert.doesNotMatch(readFileSync(profile, "utf8"), /shed-godot-/);
  rmSync(profile);
  await title("Run and build options");
  await btn("Play with temporary saves");
  let saves = "";
  for (let i = 0; i < 100 && !saves; i++) {
    await delay(150);
    if (existsSync(profile)) saves = readFileSync(profile, "utf8");
  }
  assert.match(saves, /shed-godot-/);
  assert.ok(existsSync(saves));
  await btn("Hide");
  await p
    .locator(".playCurrent")
    .getByRole("button", { name: "Stop playtest" })
    .click();
  for (let i = 0; i < 60 && existsSync(saves); i++) await delay(150);
  assert.ok(!existsSync(saves));
  console.log(
    "Failed build blocks play, successful build before Godot, inline stop passed",
  );
});
