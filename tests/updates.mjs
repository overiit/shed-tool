import { browserFixture } from "./browser-fixture.mjs";
import assert from "node:assert/strict";
await browserFixture("updates", async (page) => {
  if (await page.getByText(/Shed .*\+local/).count())
    assert.equal(
      await page
        .getByLabel("Check GitHub for updates every six hours")
        .isChecked(),
      false,
    );
  await page.getByText("Check for updates", { exact: true }).click();
  const install = page.getByText(/Install and restart/);
  await page.evaluate(() => (window.pause = true));
  await install.click();
  await page.locator("dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByText("Cancel download").click();
  await page.getByText(/Cancelled/).waitFor();
  await page.evaluate(() => {
    window.pause = false;
    window.block = true;
  });
  await install.click();
  await page.getByText(/Job started/).waitFor();
  assert.equal(
    await page.evaluate(() => window.calls.includes("install")),
    false,
  );
  await page.evaluate(() => {
    window.block = false;
    window.calls = [];
  });
  await install.click();
  await page.getByText(/Installer test/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls), [
    "flush",
    "download",
    "flush",
    "install",
  ]);
  console.log(
    "Update cancellation, second readiness check and installer handoff passed",
  );
});
