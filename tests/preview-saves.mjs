import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { browserFixture } from "./browser-fixture.mjs";

await browserFixture("preview-saves", async (p) => {
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const item = p.getByRole("checkbox", { name: "Use temporary Godot saves" });
  const launch = () => p.evaluate(() => window.launch);
  const calls = () =>
    p.evaluate(() => window.calls.filter((a) => a.op === "checkEngine"));
  const save = async (name) => {
    const dir = process.env.SHED_SCREENSHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await p
      .locator("dialog")
      .first()
      .screenshot({ path: dir + "/" + name + ".png" });
  };
  await item.waitFor();
  assert(await item.isChecked());
  await click("Check engine");
  await p
    .getByRole("dialog", { name: "Confirm action" })
    .getByRole("button", { name: "Cancel" })
    .click();
  assert.deepEqual(await calls(), []);
  await click("Check engine");
  await click("Continue");
  await p.getByText(/No export templates/).waitFor();
  assert.deepEqual(await calls(), [
    { op: "checkEngine", args: { engine: "/tools/godot", approved: true } },
  ]);
  assert.equal(await launch(), null);
  await save("preview-saves");
  await click("Test version");
  await click("Continue");
  assert.equal((await launch()).program.temporarySaves, true);
  await item.uncheck();
  await click("Test version");
  await p
    .getByRole("dialog", { name: "Confirm action" })
    .getByText(/overwrite your regular saves/)
    .waitFor();
  await click("Continue");
  assert.equal((await launch()).program.temporarySaves, false);
  const select = p.locator(".primaryTest select");
  await select.selectOption("custom");
  await p.getByText(/Custom commands can overwrite/).waitFor();
  await p.locator(".primaryTest textarea").fill("demo");
  await click("Test version");
  await click("Continue");
  assert.equal((await launch()).program, undefined);
  assert.equal((await launch()).cmd, "demo");
  await select.selectOption("game");
  assert(await item.isChecked());
  await p.setViewportSize({ width: 430, height: 820 });
  await p.evaluate(() => {
    window.missing = 2;
    window.display("shared");
  });
  await p.getByText(/2 missing Git LFS/).waitFor();
  assert(await item.isChecked());
  assert(await p.getByRole("button", { name: "Test version" }).isDisabled());
  assert(
    await p
      .locator("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await save("preview-saves-shared");
  await p.evaluate(() => {
    window.missing = 0;
    window.display("mismatch");
  });
  await p.getByText(/This note refers to abc456/).waitFor();
  assert(await p.getByRole("button", { name: "Test version" }).isDisabled());
  await p.evaluate(() => window.display("current"));
  await p.locator(".launch button").first().click();
  assert.deepEqual(await launch(), { mode: "play", path: "game" });
  await p.getByTitle("Run and build options").click();
  await click("Play with temporary saves");
  assert.deepEqual(await launch(), { mode: "play-temporary", path: "game" });
  console.log(
    "Play options, save warnings, engine consent and asset checks passed.",
  );
});
