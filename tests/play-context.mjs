import { browserFixture } from "./browser-fixture.mjs";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";
await browserFixture("play-context", async (p) => {
  const inline = p.locator(".playCurrent");
  const snap = async (name) => {
    const dir = process.env.SHED_SCREENSHOTS;
    if (dir) {
      mkdirSync(dir, { recursive: true });
      await p.screenshot({
        path: join(dir, "play-" + name + ".png"),
        animations: "disabled",
      });
    }
  };
  const setup = async (state) => {
    await p.evaluate((s) => {
      delete window.update;
      window.setup(s);
    }, state);
    await p.waitForFunction(() => !!window.update);
    if (!state?.empty) {
      await inline.waitFor();
      await p.locator(".top .launch > .primary:not(.launchMenu)").waitFor({ state: "hidden" });
    }
  };
  const update = (patch) => p.evaluate((s) => window.update(s), patch);
  const calls = () => p.evaluate(() => window.calls);
  const button = (name) => p.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const preview = {
    id: "baseline",
    name: "Test main",
    preview: { branch: "main", sha: "abcf1234", approved: true },
  };
  const prepare = {
    id: "prepare",
    shortcut: "prepare",
    name: "Compile scripts",
  };
  const failed = {
    id: "build",
    shortcut: "build",
    name: "Package release",
    exit: 2,
  };
  await p.setViewportSize({ width: 840, height: 550 });
  await setup();
  await inline.getByText("3 local changes included").waitFor();
  await p
    .locator(".top .launch")
    .getByText("Actions", { exact: true })
    .waitFor();
  assert.equal(await inline.count(), 1);
  assert.equal(
    await p.locator(".feed article:last-child .playCurrent").count(),
    1,
  );
  assert.equal(await button("Playtest").count(), 0);
  await snap("workspace");
  assert.deepEqual(await calls(), []);
  await click("Play current version");
  assert.deepEqual(await calls(), [["play", "game"]]);
  await setup({ empty: true });
  await button("Playtest").waitFor();
  await p.getByTitle("Project actions").click();
  await button("Play with temporary saves").waitFor();
  await snap("header");
  await click("Play with temporary saves");
  assert.deepEqual(await calls(), [["play-temporary", "game"]]);
  await p.mouse.move(0, 0);
  await setup({ shortcuts: ["prepare", "build"] });
  await click("Build and play");
  await inline.getByText("Building before play").click();
  assert.deepEqual(await calls(), [
    ["terminal", "dotnet build", "prepare"],
    ["log", "prepare"],
  ]);
  await update({ tabs: [{ ...prepare, exit: 1 }] });
  await inline.getByText("View error").click();
  assert.deepEqual((await calls()).at(-1), ["log", "prepare"]);
  await snap("failed");
  await update({
    tabs: [{ ...failed, report: { branch: "lighting", revision: "abcde012" } }],
  });
  await inline.getByText("From abcde012").waitFor();
  await update({
    head: "abcde012",
    tabs: [{ ...failed, report: { branch: "main", revision: "abcde012" } }],
  });
  await inline.getByText("From main").waitFor();
  await update({
    tabs: [
      {
        ...failed,
        report: { branch: "lighting", revision: "abcde012", changed: 2 },
      },
    ],
  });
  await inline.getByText("Edits changed since launch").waitFor();
  await update({ changed: 2 });
  await inline.getByText("2 local changes included").waitFor();
  assert.equal(await inline.getByText("Edits changed since launch").count(), 0);
  assert.match(
    await inline.locator(".runLog").getAttribute("title"),
    /At launch: lighting .*abcde012.*Rerun after editing/,
  );
  await setup({ shortcuts: ["prepare"] });
  await click("Build and play");
  await update({ engine: "/another", tabs: [{ ...prepare, exit: 0 }] });
  await p.waitForFunction(() => window.calls.some(([op]) => op === "notice"));
  assert.deepEqual(
    (await calls()).map(([op]) => op),
    ["terminal", "notice"],
  );
  await setup({ shortcuts: ["prepare"] });
  await click("Build and play");
  await update({ folder: "other-game", tabs: [{ ...prepare, exit: 0 }] });
  await p.waitForFunction(() => window.calls.some(([op]) => op === "notice"));
  assert.deepEqual(
    (await calls()).map(([op]) => op),
    ["terminal", "notice"],
  );
  await setup({ shortcuts: ["prepare"] });
  await p.getByTitle("Run and build options").click();
  await click("Play with temporary saves");
  await inline.getByText("Building before play").waitFor();
  await update({ engine: null, changed: 5 });
  await inline.getByText("5 local changes included").waitFor();
  await update({ engine: "/godot", tabs: [{ ...prepare, exit: 0 }] });
  await p.waitForFunction(() =>
    window.calls.some(([op]) => op === "play-temporary"),
  );
  assert.deepEqual(await calls(), [
    ["terminal", "dotnet build", "prepare"],
    ["play-temporary", "game"],
  ]);
  await setup({
    preview: { ...preview, preview: { ...preview.preview, approved: false } },
    changed: 4,
  });
  await inline.getByText("4 local changes included").waitFor();
  assert.equal(await button("Stop preview").count(), 0);
  await update({ preview });
  await inline.getByText("Primary test running").waitFor();
  await inline.getByText("main / abcf1234").click();
  await click("Stop preview");
  assert.deepEqual(await calls(), [
    ["log", "baseline"],
    ["stop", "baseline"],
  ]);
  await snap("primary");
  await update({ preview: { ...preview, stopped: true } });
  await inline.getByText("Stopping preview...").waitFor();
  assert.equal(await button("Stop preview").count(), 0);
  await update({
    preview: {
      ...preview,
      exit: 1,
      preview: { ...preview.preview, shared: true },
    },
  });
  await inline.getByText("Shared test failed").click();
  assert.deepEqual((await calls()).at(-1), ["log", "baseline"]);
  await p.setViewportSize({ width: 425, height: 670 });
  await setup({
    software: true,
    shortcuts: ["run", "build", "test"],
    tabs: [{ ...failed, exit: null }],
  });
  await button("Stop build").waitFor();
  await click("Stop build");
  await snap("build");
  await click("Run current version");
  assert.deepEqual(await calls(), [
    ["stop", "build"],
    ["terminal", "bun dev", "run"],
  ]);
  await update({ tabs: [failed, { shortcut: "test", id: "tests", exit: 1 }] });
  await inline.getByText("Build failed", { exact: true }).click();
  await inline.getByText("Tests failed", { exact: true }).click();
  assert.deepEqual((await calls()).slice(-2), [
    ["log", "build"],
    ["log", "tests"],
  ]);
  assert(await inline.evaluate((el) => el.clientWidth >= el.scrollWidth));
  await snap("software");
  await update({ empty: true });
  await button("Run").waitFor();
  await p.getByTitle("Project actions").click();
  await p
    .locator(".launchList:visible")
    .getByText("Build failed", { exact: true })
    .click();
  assert.deepEqual((await calls()).at(-1), ["log", "build"]);
  console.log(
    "Current files, primary preview, temporary saves, build cancellation, failures and software logs passed",
  );
});
