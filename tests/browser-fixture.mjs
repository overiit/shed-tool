import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
export async function browserFixture(name, run) {
  const content = execFileSync(
    "bun",
    ["build", "tests/" + name + ".jsx", "--target=browser", "--minify"],
    { encoding: "utf8", maxBuffer: 14000000 },
  );
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 940 },
    });
    const errors = [];
    page.on("pageerror", (error) => {
      console.error(error);
      errors.push(error);
    });
    page.setDefaultTimeout(10000);
    await page.route("http://127.0.0.1/", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: "<!doctype html><body><div id=root></div></body>",
      }),
    );
    await page.goto("http://127.0.0.1/");
    await page.addStyleTag({ path: "dist/style.css" });
    await page.addScriptTag({ content });
    await run(page);
    if (errors.length) throw errors[0];
  } finally {
    await browser.close();
  }
}
