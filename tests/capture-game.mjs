import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const cwd = mkdtempSync(join(tmpdir(), "shed capture "));
try {
  execFileSync("git", ["init", "-q"], { cwd });
  copyFileSync(
    "src-tauri/src/agents/capture-godot.ps1",
    join(cwd, "capture.ps1"),
  );
  writeFileSync(
    join(cwd, "project.godot"),
    `config_version=5
[application]
config/name="Capture check"
run/main_scene="res://game.tscn"
[display]
window/size/viewport_width=320
window/size/viewport_height=240
[rendering]
renderer/rendering_method="gl_compatibility"
`,
  );
  writeFileSync(
    join(cwd, "game.tscn"),
    `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://game.gd" id="1"]

[node name="Game" type="Node2D"]
script = ExtResource("1")
`,
  );
  writeFileSync(
    join(cwd, "game.gd"),
    `extends Node2D
func _process(delta):
    position.x += delta * 40
func _draw():
    draw_circle(Vector2(50,120),30,Color.CYAN)
func _ready():
    var player = AudioStreamPlayer.new()
    add_child(player)
    player.stream = AudioStreamWAV.load_from_file("res://effect.wav")
    player.play()
`,
  );
  execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "anoisesrc=duration=1:amplitude=0.01",
      "effect.wav",
    ],
    { cwd },
  );
  execFileSync(
    "pwsh",
    [
      "-NoProfile",
      "-File",
      "capture.ps1",
      "-Project",
      ".",
      "-OutputFolder",
      ".",
    ],
    { cwd, timeout: 45000, stdio: "inherit" },
  );
  for (const name of ["scene.png", "game.webm", "sound.wav"]) {
    assert.ok(statSync(join(cwd, name)).size > 500);
    execFileSync(
      "ffmpeg",
      ["-v", "error", "-xerror", "-i", name, "-f", "null", "-"],
      { cwd },
    );
  }
  console.log("Godot screenshot, gameplay video and sound export passed");
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
}
