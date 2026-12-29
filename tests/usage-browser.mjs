import { browserFixture } from "./browser-fixture.mjs";
import assert from "node:assert/strict";
await browserFixture("usage-browser", async (page, _open, origin) => {
  const source = page.getByLabel("Usage source");
  const period = page.getByLabel("Usage period");
  const stats = page.locator(".usageStats");
  const counts = page.locator(".usageGrid strong");
  const bars = page.locator(".usageBars button[aria-disabled=false]");
  const inspect = page.locator(".usageInspector");
  const rows = page.locator(".usageConversation");
  const network = [];
  page.on("request", (r) => {
    if (
      ![origin + "/geist.woff2", origin + "/geist-mono.woff2"].includes(r.url())
    )
      network.push(r.url());
  });
  await source.selectOption("");
  assert.doesNotMatch(
    await stats.textContent(),
    /Private draft|local-draft|sensitive|hidden transcript/,
  );
  await page
    .locator("dialog")
    .screenshot({ path: ".context/screens/usage-overview.png" });
  await page.getByRole("button", { name: "Cost", exact: true }).click();
  await bars.last().focus();
  await page.keyboard.press("Enter");
  await inspect.getByText("Widen the serving counter").waitFor();
  assert.equal(await counts.nth(2).textContent(), "4");
  assert.equal(await counts.last().textContent(), "$0.37");
  assert.equal(await rows.count(), 3);
  await rows.first().locator("summary").first().click();
  await inspect.getByText("Open chat").click();
  assert.deepEqual(await page.evaluate(() => window.opened), {
    root: "side",
    thread: "f",
  });
  await inspect
    .getByText("Cost unavailable", { exact: true })
    .first()
    .waitFor();
  await page.locator(".dialogbody").evaluate((el) => (el.scrollTop = 0));
  await page
    .locator(".usageGrid")
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page
    .locator("dialog")
    .screenshot({ path: ".context/screens/usage-inspector.png" });
  await rows.last().locator("summary").first().click();
  assert.equal(await rows.last().getByText("Open chat").count(), 0);
  await page.locator(".usageReport summary").first().click();
  assert.doesNotMatch(await stats.textContent(), /internal|hidden transcript/);
  await page.getByText("Back to previous dates").click();
  assert.equal(await period.inputValue(), "30");
  await page.waitForFunction(
    () =>
      document.activeElement ===
      document.querySelector(".usageInspector > summary"),
  );
  await source.selectOption("private");
  await inspect.locator("summary").first().click();
  await inspect.getByText("Private draft").waitFor();
  assert.equal(await counts.nth(2).textContent(), "1");
  await source.selectOption("local");
  assert.doesNotMatch(
    await stats.textContent(),
    /Private draft|local-draft|sensitive/,
  );
  await period.selectOption("1");
  await page
    .locator(".serverTool > summary")
    .filter({ hasText: "gpt-5.3-codex" })
    .click();
  for (const input of await page.locator(".serverTool[open] input").all())
    await input.fill("1");
  await page
    .getByText(/estimated\./)
    .first()
    .waitFor();
  assert.equal(await counts.last().textContent(), "$0.1375");
  await page.setViewportSize({ width: 480, height: 790 });
  await bars.first().click();
  await rows.first().locator("summary").first().click();
  assert(await stats.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.getByLabel("Usage project").selectOption("other");
  await inspect.getByText("Deli lunch rush").waitFor();
  await rows.first().locator("summary").first().click();
  assert.equal(await inspect.getByText("Open chat").count(), 0);
  assert.doesNotMatch(
    await stats.textContent(),
    /Private draft|local-draft|sensitive/,
  );
  await source.selectOption("private");
  await inspect.locator("summary").first().click();
  await inspect.getByText("Private draft").waitFor();
  assert.equal(await counts.nth(2).textContent(), "1");
  await source.selectOption("local");
  await page.getByLabel("Usage project").selectOption("indexed");
  await inspect.locator("summary").first().click();
  await inspect
    .getByText("Counter".repeat(14), { exact: false })
    .first()
    .waitFor();
  assert(await stats.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  assert.doesNotMatch(
    await stats.textContent(),
    /Private draft|local-draft|sensitive/,
  );
  assert.deepEqual(network, []);
});
