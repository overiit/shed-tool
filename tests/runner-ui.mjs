import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(5000);
  await p.route("http://127.0.0.1/", (r) =>
    r.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }),
  );
  await p.route("**/v1/runners", (r) =>
    r.fulfill({
      json: [
        {
          id: "mac",
          name: "Studio",
          platform: "macOS",
          approved: true,
          online: true,
          actions: ["Profile"],
        },
      ],
    }),
  );
  await p.goto("http://127.0.0.1/");
  await p.addScriptTag({
    content: execFileSync(
      "bun",
      ["build", "tests/runner-ui.tsx", "--target=browser", "--minify"],
      { maxBuffer: 8000000, encoding: "utf8" },
    ),
  });
  await p.getByText("Profile", { exact: true }).click();
  await p.getByText("Continue", { exact: true }).click();
  await p.locator('body[data-sent="Profile"]').waitFor();
  await p.getByText("Restart a paired runner", { exact: false }).click();
  const args = JSON.parse(await p.locator("body").getAttribute("data-args"));
  assert.equal(args[args.indexOf("--repo") + 1], "/main");
  console.log("New runner action and stable restart path passed");
} finally {
  await browser.close();
}
