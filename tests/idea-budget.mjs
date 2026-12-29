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
  await p.evaluate(() => {
    window.pause = true;
  });
  await message.fill("Review the kitchen.");
  await p.getByTitle("Send", { exact: true }).click();
  await p.waitForFunction(() => window.resume !== undefined);
  await message.fill("Compare three alternatives.");
  await images.check();
  await limit.selectOption("3");
  await p.getByTitle("Queue after this response").click();
  await p
    .locator(".messageQueue")
    .getByText(/Requested 3 images/)
    .waitFor();
  await p.evaluate(() => window.resume());
  await p.waitForFunction(
    () =>
      window.calls.length === 4 &&
      window.project.messages.at(-1)?.state === "done",
  );
  const queued = await p.evaluate(() => window.calls[3]);
  assert(queued.concepts && !queued.subagents && queued.readOnly);
  assert.match(queued.prompt, /3 original concept images/);
  await images.check();
  await p.getByTitle("Agent and model").click();
  await p.getByText("Claude Code default", { exact: true }).click();
  await p.getByText(/Turn off concept images to continue/).waitFor();
  await images.click();
  assert.equal(await images.count(), 0);
  await p.evaluate(() => {
    const idea = window.project.entries[0];
    idea.stage = "Dismissed";
    idea.dismissalReason = "Too dim outdoors";
  });
  const ask = async (count) => {
    await message.fill("What should be tested?");
    await p.getByTitle("Send", { exact: true }).click();
    await p.waitForFunction(
      (n) =>
        window.calls.length === n &&
        window.project.messages.at(-1)?.state === "done",
      count,
    );
  };
  await ask(5);
  assert(
    await p.evaluate(
      () =>
        !window.calls[4].attachments.length &&
        !JSON.stringify(window.calls[4]).includes("Too dim outdoors"),
    ),
  );
  await p.getByRole("button", { name: "References", exact: true }).click();
  await p.getByText(/^Dismissed suggestions/).click();
  await p.getByRole("checkbox", { name: /^Dismissed suggestion / }).check();
  await p.getByRole("button", { name: "Add to draft" }).click();
  await ask(6);
  assert(
    await p.evaluate(
      () =>
        window.calls[5].attachments.length === 1 &&
        window.staged[window.calls[5].attachments[0].staged] ===
          "Dismissed suggestion: Improve contrast\nReason: Too dim outdoors",
    ),
  );
  await ask(7);
  assert(
    await p.evaluate(
      () =>
        !window.calls[6].attachments.length &&
        !JSON.stringify(window.calls[6]).includes("Too dim outdoors"),
    ),
  );
});
