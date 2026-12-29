import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { desktop, gitFor, linuxTest, wait } from "./linux-harness.mjs";

const project = `config_version=5

[application]
config/name="Kitchen timer"
config/features=PackedStringArray("4.5", "GL Compatibility")
run/main_scene="res://timer.tscn"
run/max_fps=30

[audio]
driver/driver="Dummy"

[display]
window/size/viewport_width=400
window/size/viewport_height=240

[rendering]
renderer/rendering_method="gl_compatibility"
`;

const scene = `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://timer.gd" id="1"]

[node name="Timer" type="Label"]
script = ExtResource("1")
`;

const script = `extends Label

var frames := 0
var replay := FileAccess.file_exists("res://.frame-20")

func _process(_delta):
    frames += 1
    text = "Kitchen timer %d" % frames
    if frames == 1 or frames == 20:
        var marker = FileAccess.open("res://.frame-%d" % frames, FileAccess.WRITE)
        marker.store_string(str(OS.get_process_id()))
        marker.close()
    if replay and frames == 20:
        print("Timer replay finished")
        get_tree().quit(0)
    if Time.get_ticks_msec() > 60000:
        get_tree().quit(1)
`;

await linuxTest(async (home) => {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const engine = process.env.SHED_TEST_GODOT;
  assert(engine && process.env.PATH.split(":")[0] + "/godot" === engine);
  const repo = join(home, "Dinner service");
  const game = join(repo, "Kitchen timer");
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, "project.godot"), project);
  writeFileSync(join(game, "timer.tscn"), scene);
  writeFileSync(join(game, "timer.gd"), script);
  writeFileSync(join(repo, ".gitignore"), ".godot/\n.frame-*\n");
  const git = gitFor(home, repo);
  git("init", "-b", "main");
  git("add", ".");
  git(
    "-c",
    "user.name=Kitchen",
    "-c",
    "user.email=kitchen@example.test",
    "commit",
    "-m",
    "Add kitchen timer",
  );
  const head = git("rev-parse", "HEAD");
  const frame = (n) => {
    const marker = join(game, ".frame-" + n);
    return existsSync(marker) ? Number(readFileSync(marker, "utf8")) : 0;
  };
  const { button, clickButton, visible, execute, approve, snap } =
    await desktop(home, repo);
  const actions = 'dialog[open][aria-label="Project actions"]';
  const launch = ".top .launch > button.primary:not(.launchMenu)";
  const canPlay = () =>
    wait("Playtest available", () =>
      execute(
        (selector) =>
          document.querySelector(selector)?.innerText.trim() === "Playtest",
        launch,
      ),
    );
  await canPlay();
  await button("Project actions", ".top .launch");
  await button("More actions");
  await visible(actions + " .godotSetup");
  await button("Check engine", actions);
  const confirmation = 'dialog[open][aria-label="Confirm action"]';
  await visible(confirmation);
  const versionShown = () =>
    execute(() =>
      document
        .querySelector(".godotSetup")
        ?.textContent.includes("Godot 4.5.1.stable"),
    );
  assert.equal(await versionShown(), false);
  await approve(confirmation, "Continue");
  await wait("approved Godot version", versionShown);
  assert.equal(frame(1), 0);
  await snap("godot-setup");
  const started = Date.now();
  await clickButton(actions + " .actionGrid button.primary", "Playtest");
  await wait("Godot frames", () => frame(20) > 1, 25000);
  const pid = frame(1);
  assert.equal(frame(20), pid);
  assert.equal(realpathSync("/proc/" + pid + "/exe"), realpathSync(engine));
  assert.equal(
    await execute(() => !!document.querySelector("dialog[open]")),
    false,
  );
  await snap("godot-playing");
  await clickButton(launch, "Stop playtest");
  await wait("Godot exited", () => !existsSync("/proc/" + pid), 8000);
  assert(Date.now() - started < 50000);
  await canPlay();
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("status", "--porcelain"), "");
  const output = (expected, excluded) =>
    execute(
      (messages, without) =>
        Array.from(document.querySelectorAll(".xterm-rows")).some((el) => {
          const text = el.textContent.replace(/\s+/g, " ");
          return (
            el.offsetWidth &&
            messages.every((message) => text.includes(message)) &&
            !text.includes(without)
          );
        }),
      expected,
      excluded,
    );
  await wait("stopped by user", () =>
    output(["Stopped by you."], "Process exited with code"),
  );
  await snap("godot-stopped");
  await clickButton(launch, "Playtest");
  await wait("new Godot run", () => frame(20) > 1 && frame(20) !== pid, 25000);
  await canPlay();
  await wait("normal completion", () =>
    output(
      ["Timer replay finished", "Process exited with code 0"],
      "Stopped by you.",
    ),
  );
  assert.equal(git("status", "--porcelain"), "");
  await snap("godot-replay");
  console.log(
    "Verified Godot version, playtest frames, process exit and tracked game files",
  );
});
