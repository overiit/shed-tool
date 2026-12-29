import { browserFixture } from "./browser-fixture.mjs";
import assert from "node:assert/strict";
await browserFixture("idea-budget", async (p) => {
  const images = p.getByLabel("Concept images", { exact: true });
  const limit = p.getByLabel("Concept image limit");
  const composer = p.locator(".composer");
  const message = p.getByLabel("Message", { exact: true });
  await message.fill(
    "Compare two ways to show players which dish is ready for pickup.",
  );
  assert.equal(await limit.count(), 0);
  assert.equal(await p.getByTitle("Allow subagents").count(), 0);
  await images.check();
  assert.equal(await limit.inputValue(), "1");
  await limit.selectOption("2");
  assert.match(await composer.innerText(), /No spending cap/);
  await message.focus();
  const bounds = await composer.boundingBox();
  assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 1440);
  await composer.screenshot({ path: ".context/screens/idea-budget.png" });
  await p.setViewportSize({ width: 430, height: 680 });
  assert(await composer.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
  await composer.screenshot({
    path: ".context/screens/idea-budget-narrow.png",
  });
  await p.getByTitle("Send", { exact: true }).click();
  await p.waitForFunction(
    () => window.project.messages.at(-1)?.state === "done",
  );
  assert.equal(await images.isChecked(), false);
  const first = await p.evaluate(() => ({
    args: window.calls[0],
    files: window.project.messages.at(-1).attachments.map((f) => f.name),
    idea: window.project.entries[0].attachments.map((f) => f.name),
  }));
  assert(first.args.readOnly && !first.args.subagents && first.args.concepts);
  assert.match(first.args.prompt, /2 original concept images/);
  assert.deepEqual(first.files, ["concept-1.png", "concept-2.png"]);
  assert.deepEqual(first.idea, ["concept-2.png"]);
  await images.check();
  assert.equal(await limit.inputValue(), "1");
  await images.uncheck();
  await message.fill("What about color contrast?");
  await p.getByTitle("Send", { exact: true }).click();
  await p.waitForFunction(
    () =>
      window.calls.length === 2 &&
      window.project.messages.at(-1).state === "done",
  );
  assert(
    await p.evaluate(
      () =>
        !window.calls[1].concepts &&
        !window.calls[1].subagents &&
        !window.project.messages.at(-1).attachments.length,
    ),
  );
});
