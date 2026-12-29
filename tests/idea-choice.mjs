import { browserFixture } from "./browser-fixture.mjs";
import assert from "node:assert/strict";
await browserFixture("idea-choice", async (p, open) => {
  const button = (name, page = p) =>
    page.getByRole("button", { name, exact: true });
  const shot = async (label) => {
    const dialog = p.getByRole("dialog");
    await dialog
      .locator("img")
      .evaluateAll((images) => Promise.all(images.map((im) => im.decode())));
    await p.evaluate(() => document.fonts.ready);
    assert(
      await dialog
        .locator(".dialogbody")
        .evaluate((el) => el.scrollWidth === el.clientWidth),
    );
    await dialog.screenshot({
      path: ".context/screens/idea-choice-" + label + ".png",
    });
  };
  await button("Compare").first().click();
  assert(!(await p.locator("body").innerText()).includes("Sensitive"));
  const b = p.getByRole("radio", {
    name: "Choose Group exports in a side panel",
  });
  await p.getByRole("radio").first().focus();
  await p.keyboard.press("ArrowRight");
  assert(await b.isChecked());
  await shot("wide");
  await button("survey.png", p.getByRole("dialog")).nth(1).click();
  await button("Preview survey.png").click();
  assert.equal(await p.evaluate(() => window.preview), "survey.png");
  await p.setViewportSize({ width: 405, height: 760 });
  await p.getByLabel("Include survey.png").scrollIntoViewIfNeeded();
  await shot("narrow");
  await p.getByLabel("Include survey.png").uncheck();
  await button("Open workspace draft").click();
  await p.getByLabel("Workspace prompt", { exact: true }).waitFor();
  const result = await p.evaluate(() => window.review);
  assert.equal(result.image, undefined);
  assert(
    result.text.includes("Group exports") &&
      !/Earlier context|inline|Sensitive/.test(result.text),
  );
  assert.equal(result.chats, 1);
  assert(result.stages.every((s) => s === "Suggested"));
  const q = await open();
  await q.getByTitle("Inspect suggestions").click();
  await button("Compare", q).click();
  await q
    .getByLabel("Suggestion B")
    .selectOption({ label: "Support keyboard export" });
  await q
    .getByRole("radio", { name: "Choose Support keyboard export" })
    .check();
  assert.equal(await q.getByRole("dialog").getByRole("checkbox").count(), 0);
  await q.evaluate(() => window.change());
  await q.getByText(/A suggestion changed/).waitFor();
  assert.equal(await button("Open workspace draft", q).count(), 0);
  await q.keyboard.press("Escape");
  await button("Compare", q).click();
  await button("Open workspace draft", q).click();
  await q.getByLabel("Workspace prompt", { exact: true }).waitFor();
  assert.equal(await q.evaluate(() => window.review.image), "reference.png");
  const r = await open();
  await r.getByPlaceholder("Find a suggestion").fill("keyboard");
  await r.evaluate(() => (window.readOnly = true));
  await button("Workspace draft", r).click();
  assert.equal(await r.getByRole("radio").count(), 0);
  await button("Open workspace draft", r).click();
  await r.getByLabel("Workspace prompt").waitFor();
  assert.equal(await r.evaluate(() => window.review.image), undefined);
  assert.match(await r.evaluate(() => window.review.text), /^Review this idea/);
  const t = await open();
  await t.evaluate(() => (window.existing = "keep my draft"));
  await button("Compare", t).first().click();
  await button("Open workspace draft", t).click();
  await button("Cancel", t).click();
  assert.equal(await t.evaluate(() => window.review), undefined);
  await button("Open workspace draft", t).click();
  await button("Continue", t).waitFor();
  await t.evaluate(() => (window.switched = true));
  await button("Continue", t).click();
  assert.equal(await t.evaluate(() => window.review), undefined);
  assert.equal(
    await t.evaluate(() => window.notice),
    "Workspace changed. Draft not opened.",
  );
  await t.evaluate(() => (window.switched = false));
  await button("Open workspace draft", t).click();
  await button("Continue", t).waitFor();
  await t.evaluate(() => window.restrict());
  await button("Continue", t).click();
  await t.waitForFunction(() => window.notice?.includes("suggestion changed"));
  assert.equal(await t.evaluate(() => window.review), undefined);
  const keyboard = await open();
  await keyboard.getByTitle("Inspect suggestions").click();
  await keyboard.getByTitle("Dismiss suggestion").click();
  await button("Dismiss", keyboard.getByRole("dialog")).click();
  await keyboard
    .locator('.proposalList button[aria-current="true"]:focus')
    .waitFor();
  await button("Dismissed", keyboard).click();
  await button("Add reason", keyboard).waitFor();
  await button("Restore", keyboard).click();
  await keyboard.locator(".catalogBlank:focus").waitFor();
  await button("Back to suggestions", keyboard).click();
  await keyboard.locator(".proposalList button").nth(2).waitFor();
  console.log(
    "Selected-only workspace drafts, stale results and keyboard comparison passed",
  );
});
