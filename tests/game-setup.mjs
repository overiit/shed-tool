import { browserFixture } from "./browser-fixture.mjs";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";

await browserFixture("play-context", async (p) => {
  const button = (name) => p.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const calls = () => p.evaluate(() => window.calls);
  const issue = p.locator(".gameAdvice");
  async function snap(name) {
    const dir = process.env.SHED_SCREENSHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await p.screenshot({
      path: dir + "/game-" + name + ".png",
      animations: "disabled",
    });
  }
  await p.setViewportSize({ width: 840, height: 615 });
  await p.evaluate(() => {
    window.snapshot = {
      path: "/tools/godot",
      required: "4.8",
      local: false,
      scene: { state: "uid", value: "uid://bg7t6jm4" },
      imported: false,
    };
    window.__TAURI_INTERNALS__ = {
      invoke: async (command, { op, args }) => {
        if (op === "engine") {
          if (args.path !== "game") throw Error("Unexpected game folder");
          return window.snapshot;
        }
        if (op === "checkEngine") {
          window.calls.push([op, args]);
          return { version: "4.7.stable", templates: false, import: true };
        }
        throw Error("Unexpected " + command);
      },
    };
    window.setup({ inspect: true });
  });
  await button("Check asset imports").waitFor();
  await snap("guidance");
  await click("Check asset imports");
  await issue.getByText(/No import folder found/).waitFor();
  await snap("new-workspace");
  assert.deepEqual(await calls(), []);
  await click("Check engine");
  await click("Cancel");
  assert.deepEqual(await calls(), []);
  await click("Check engine");
  await click("Continue");
  await p.getByText(/too old/).waitFor();
  assert.deepEqual(await calls(), [
    ["checkEngine", { engine: "/tools/godot", approved: true }],
  ]);
  await click("Open game folder");
  await click("game/project.godot");
  await click("Open in Godot");
  assert.deepEqual((await calls()).slice(1), [
    ["folder", "game"],
    ["file", "game/project.godot"],
    ["godot", "game"],
  ]);
  const recheck = async (patch) => {
    await p.evaluate((data) => Object.assign(window.snapshot, data), patch);
    await click("Recheck");
  };
  await recheck({ imported: true });
  await issue.waitFor({ state: "hidden" });
  await p.getByText(/^Checked /).waitFor();
  await recheck({
    imported: false,
    scene: { state: "found", value: "res://menu.tscn" },
  });
  await issue.getByText("Check asset imports").waitFor();
  await p.evaluate(() => {
    window.snapshot.imported = true;
    window.update({
      tabs: [
        {
          id: "editor",
          program: { name: "editor" },
          exit: 0,
          finished: Date.now(),
        },
        { id: "play", program: { name: "play" } },
      ],
    });
  });
  await issue.waitFor({ state: "hidden" });
  await p.evaluate(() => window.update({ tabs: [] }));
  await recheck({
    scene: { state: "missing", value: "res://restaurant/old-dining-room.tscn" },
  });
  await issue.getByText("Main scene not found").waitFor();
  await p.setViewportSize({ width: 450, height: 630 });
  assert(
    await p
      .locator(".godotSetup")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await snap("missing-scene");
  await recheck({ scene: { state: "unset", value: "" }, path: "" });
  await issue.getByText("No default main scene").waitFor();
  await p.getByText(/Godot not found/).waitFor();
  assert.equal(await button("Check engine").count(), 0);
  await click("Close");
  await click("Set up playtest");
  await button("Select Godot").waitFor();
  await click("Close");
  await p.evaluate(() => window.setup({ inspect: true, shortcuts: ["run"] }));
  await button("Run current version").waitFor();
  assert.equal(await button("No default main scene").count(), 0);
  await p.evaluate(() =>
    window.setup({
      tabs: [{ id: "fail", program: { name: "play" }, exit: 1 }],
    }),
  );
  await click("Check game setup");
  assert.deepEqual(await calls(), [["more"]]);
  console.log(
    "Game folder, import advice, scene checks, approved engine check, failures and custom run passed",
  );
});
