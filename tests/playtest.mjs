import { desktop } from "./harness.mjs";
import { join } from "node:path";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  renameSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

await desktop("playtest", async ({ p, git, btn, title, repo, snap }) => {
  const folder = join(repo, "game");
  mkdirSync(folder);
  renameSync(join(repo, "project.godot"), join(folder, "project.godot"));
  writeFileSync(
    join(folder, "project.godot"),
    `config_version=5
[application]
config/name="Shed launch check"
run/main_scene="res://test.tscn"
[display]
window/size/viewport_width=320
window/size/viewport_height=240
[rendering]
renderer/rendering_method="gl_compatibility"
`,
  );
  writeFileSync(
    join(folder, "test.tscn"),
    `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://test.gd" id="1"]

[node name="Launch" type="Node"]
script = ExtResource("1")
`,
  );
  writeFileSync(
    join(folder, "test.gd"),
    `extends Node

func _ready():
    var check = FileAccess.open("res://launched.txt", FileAccess.WRITE)
    check.store_string("ready")
    check.close()
    get_tree().quit()
`,
  );
  git("add", ".");
  git("commit", "-m", "Add project in game folder");
  await title("Refresh");
  await delay(1200);
  await btn("Playtest");
  const mark = join(folder, "launched.txt");
  for (let i = 0; i < 100 && !existsSync(mark); i++) await delay(150);
  assert.equal(readFileSync(mark, "utf8"), "ready");
  await delay(600);
  await title("Project actions");
  await p.getByText("Open in Godot").first().waitFor();
  await snap("playtest");
  console.log("Nested Godot launch passed");
});
