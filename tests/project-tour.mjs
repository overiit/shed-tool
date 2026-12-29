import { browserFixture } from "./browser-fixture.mjs";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("project-tour", async (p, open) => {
  const button = (name) => p.getByRole("button", { name, exact: true });
  const box = (name) => p.getByRole("checkbox", { name, exact: true });
  await button("Find actions").click();
  await p.getByText("TypeScript / Tauri project").waitFor();
  await box("Run").check();
  await box("Check").focus();
  await p.keyboard.press("Space");
  await p.getByText(/2 selected/).waitFor();
  assert.equal(await p.getByText(/publish/).count(), 0);
  await p.screenshot({ path: ".context/screens/project-tour.png" });
  await p.evaluate(() => (window.failRead = true));
  await button("Save selected").click();
  await p.getByText(/Read temporarily unavailable/).waitFor();
  assert(await box("Check").isChecked());
  await p.evaluate(() => (window.failRead = false));
  await p.evaluate(() => (window.scripts.precheck = "bun tools/new.ts"));
  await button("Save selected").click();
  await p.getByText(/commands changed/).waitFor();
  assert.deepEqual(await p.evaluate(() => window.saved), []);
  assert(await button("Save selected").isDisabled());
  await box("Verify").check();
  await box("Desktop tests").check();
  await button("Save selected").click();
  await button("Find project actions locally").click();
  await p.setViewportSize({ width: 380, height: 675 });
  await button("Find actions").click();
  assert(await box("Verify").isDisabled());
  await box("Desktop check").check();
  assert(
    await p.locator("dialog").evaluate((e) => e.scrollWidth <= e.clientWidth),
  );
  await button("Back").click();
  await p.getByRole("button", { name: /Verify.*bun run verify/ }).click();
  await p.getByText('preverify = "bun tools/inspect.ts"').waitFor();
  await p.evaluate(() => (window.scripts.verify = "changed command"));
  await button("Refresh").click();
  await p.getByText(/changed command/).waitFor();
  await p.getByLabel("Shell command").fill("bun run missing");
  await p.getByText(/No matching script/).waitFor();
  await p.getByLabel("Shell command").fill("bun run verify && other");
  assert.equal(await p.getByText(/package.json/).count(), 0);
  await p.keyboard.press("Escape");
  await button("Find project actions locally").click();
  await button("Find actions").click();
  await box("Build").check();
  await p.evaluate(() => (window.delay = true));
  await button("Save selected").click();
  await p.waitForFunction(() => window.release !== undefined);
  await p.keyboard.press("Escape");
  await p.getByRole("dialog", { name: "Set up run" }).waitFor();
  await p.evaluate(() => window.release());
  assert.equal(await p.evaluate(() => window.saved.length), 2);
  assert(
    await p.evaluate(() =>
      window.calls.every(
        ({ op, payload }) =>
          op === "request" &&
          payload.root === "Studio" &&
          payload.service === "assets" &&
          payload.op === "readText" &&
          payload.args.path === "package.json",
      ),
    ),
  );
  const cook = await open(() => (window.cook = true));
  await cook.getByText("Godot / Rust project").waitFor();
  await cook.getByRole("button", { name: "Continue to workspace" }).waitFor();
  await cook.getByRole("button", { name: "On this computer" }).click();
  await cook.getByRole("button", { name: "Find actions" }).click();
  await cook.getByText("cargo build", { exact: true }).waitFor();
  const mixed = await open(() => (window.mixed = true));
  const click = (name) =>
    mixed.getByRole("button", { name, exact: true }).click();
  await click("Find actions");
  await mixed.getByText(/Multiple .NET projects/).waitFor();
  await mixed.getByLabel("Check", { exact: true }).check();
  await mixed.evaluate(() => (window.scripts.check = "new check"));
  await click("Save selected");
  await mixed.getByText(/commands changed/).waitFor();
  await mixed.getByText('check = "new check"').waitFor();
  await mixed.getByLabel("Check", { exact: true }).check();
  await mixed.evaluate(() => (window.pendingSave = true));
  await click("Save selected");
  await mixed.waitForFunction(() => window.failFlush !== undefined);
  await mixed.keyboard.press("Escape");
  await mixed.getByRole("dialog", { name: "Set up run" }).waitFor();
  await mixed.evaluate(() => window.failFlush());
  await mixed.waitForFunction(() => window.failure?.includes("No space"));
  console.log(
    "Project setup, script refresh, keyboard selection, cancellation and narrow layout passed",
  );
});
