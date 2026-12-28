import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const content = execFileSync(
  "bun",
  ["build", "tests/updates.jsx", "--target=browser"],
  { encoding: "utf8", maxBuffer: 8000000 },
);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.route("http://127.0.0.1/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: "<!doctype html><body></body>",
    }),
  );
  await page.goto("http://127.0.0.1/");
  await page.addScriptTag({ content });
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
} finally {
  await browser.close();
}
