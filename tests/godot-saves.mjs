import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute } from "node:path";
import assert from "node:assert/strict";

const engine = process.argv[2] || "godot";
const base = mkdtempSync(join(tmpdir(), "shed-save-check-"));
const data =
  process.platform === "win32"
    ? "APPDATA"
    : process.platform === "darwin"
      ? "HOME"
      : "XDG_DATA_HOME";
const path = (name) => join(base, name);
const normal = path("normal");
const clean = path("temporary");
const second = path("another");
const project = path("project with spaces");

try {
  for (const folder of [normal, clean, second, project]) mkdirSync(folder);
  writeFileSync(
    join(project, "test.tscn"),
    `[gd_scene load_steps=2 format=3]
[ext_resource type="Script" path="res://test.gd" id="1"]
[node name="Check" type="Node"]
script=ExtResource("1")
`,
  );
  writeFileSync(
    join(project, "test.gd"),
    `extends Node

func _ready():
    var destination = ProjectSettings.globalize_path("user://").replace("\\\\", "/")
    var expected = OS.get_environment("EXPECTED").replace("\\\\", "/")
    if not destination.begins_with(expected + "/"):
        get_tree().quit(4)
        return
    var file = "user://progress.json"
    var saved = FileAccess.get_file_as_string(file) if FileAccess.file_exists(file) else ""
    if saved != OS.get_environment("PREVIOUS"):
        get_tree().quit(5)
        return
    var out = FileAccess.open(file, FileAccess.WRITE)
    out.store_string(OS.get_environment("VALUE"))
    out.close()
    var record = FileAccess.open("res://destination", FileAccess.WRITE)
    record.store_string(ProjectSettings.globalize_path(file))
    record.close()
    get_tree().quit()
`,
  );
  const play = (folder, previous, value) => {
    const env = {
      ...process.env,
      HOME: normal,
      APPDATA: normal,
      USERPROFILE: normal,
      LOCALAPPDATA: normal,
      XDG_DATA_HOME: normal,
      XDG_CONFIG_HOME: normal,
      XDG_CACHE_HOME: normal,
      [data]: folder,
      EXPECTED: folder,
      PREVIOUS: previous,
      VALUE: value,
    };
    for (const args of [["--import"], []])
      execFileSync(engine, ["--headless", "--path", project, ...args], {
        env,
        windowsHide: true,
        stdio: "pipe",
        timeout: 35000,
      });
    const save = readFileSync(join(project, "destination"), "utf8");
    const rel = relative(folder, resolve(save));
    assert(!rel.startsWith("..") && !isAbsolute(rel));
    assert.equal(readFileSync(save, "utf8"), value);
    return save;
  };
  for (const custom of [false, true]) {
    writeFileSync(
      join(project, "project.godot"),
      `config_version=5
[application]
config/name="Shed save fixture"
run/main_scene="res://test.tscn"
config/use_custom_user_dir=${custom}
config/custom_user_dir_name="Shed fixture/custom"
[rendering]
renderer/rendering_method="gl_compatibility"
`,
    );
    const original = play(normal, "", "normal");
    const first = play(clean, "", "preview");
    play(second, "", "preview-two");
    assert.equal(readFileSync(original, "utf8"), "normal");
    assert.equal(readFileSync(first, "utf8"), "preview");
    play(normal, "normal", "normal");
  }
  console.log(
    "Godot default and custom user directories isolated via " +
      data +
      ". The normal save survived both previews.",
  );
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 4 });
}
