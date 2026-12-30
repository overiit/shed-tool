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
    check.store_string(str(OS.get_process_id()))
    check.close()
`,
  );
  git("add", ".");
  git("commit", "-m", "Add project in game folder");
  await title("Refresh");
  await delay(1200);
  await title("Project actions");
  await btn("Playtest");
  const mark = join(folder, "launched.txt");
  for (let i = 0; i < 100 && !existsSync(mark); i++) await delay(150);
  const pid = Number(readFileSync(mark, "utf8"));
  assert.ok(pid > 1);
  process.kill(pid, 0);
  await title("Project actions");
  await btn("Stop playtest");
  await title("Project actions");
  await p
    .getByRole("button", { name: "Playtest", exact: true })
    .first()
    .waitFor();
  await p.keyboard.press("Escape");
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  const project = join(folder, "project.godot");
  writeFileSync(
    project,
    readFileSync(project, "utf8").replace(
      "[application]",
      '[application]\nconfig/features=PackedStringArray("99.8")',
    ),
  );
  await title("Project actions");
  await btn("Playtest");
  await p
    .locator(".xterm-rows:visible")
    .getByText(/requires Godot 99\.8/)
    .first()
    .waitFor();
  await title("Project actions");
  await p
    .getByRole("button", { name: "Retry playtest", exact: true })
    .first()
    .waitFor();
  await p.getByText("Open in Godot").first().waitFor();
  await snap("playtest");
  console.log("Nested Godot launch, stop and engine mismatch passed");
});
