import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const content = execFileSync(
  "bun",
  ["build", "tests/assets.tsx", "--target=browser", "--minify"],
  { maxBuffer: 8000000, encoding: "utf8" },
);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({
    viewport: { width: 1600, height: 850 },
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.setContent('<!DOCTYPE html><div id="root"></div>');
  for (const name of ["style", "system", "desktop", "assets"])
    await page.addStyleTag({ path: "src/" + name + ".css" });
  await page.addScriptTag({ content });
  const list = page.locator(".assetlist");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const columns = (n) =>
    page.waitForFunction(
      (count) =>
        document.querySelector(".assetWindow .tiles")?.children.length ===
        count,
      n,
    );
  await columns(2);
  assert.equal(
    await page
      .getByTitle("textures", { exact: true })
      .locator("small")
      .textContent(),
    "10000",
  );
  assert.equal(
    await page
      .getByTitle("textures/set-42", { exact: true })
      .locator("small")
      .textContent(),
    "100",
  );
  await page.getByLabel("Select texture-0.png").check();
  const top = 431 * 138 + 27;
  await list.evaluate((el, y) => (el.scrollTop = y), top);
  const tile = page.getByTitle("textures/set-8/texture-862.png", {
    exact: true,
  });
  await tile.waitFor();
  await button("Resize").click();
  await page.waitForFunction(
    () => document.querySelector(".assetWindow .tiles")?.children.length > 2,
  );
  const inView = () =>
    tile.evaluate((el) => {
      const bounds = el.closest(".assetlist").getBoundingClientRect();
      const item = el.getBoundingClientRect();
      return item.top < bounds.bottom && item.bottom > bounds.top;
    });
  assert(await inView());
  await button("Resize").click();
  await columns(2);
  assert.equal(await list.evaluate((el) => el.scrollTop), top);
  await page.getByLabel("Select texture-862.png").check();
  await button("Attach 2").waitFor();
  await button("Next thread").click();
  await page.getByTitle("Attach texture-862.png").click();
  assert.equal(await page.locator("output").textContent(), "2:texture-862.png");
  await button("List view").click();
  await page.locator(".tileRows").first().waitFor();
  assert(await inView());
  await page.getByLabel("Group assets").selectOption("Folder");
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page
    .getByTitle("textures/set-99/texture-9999.png", { exact: true })
    .waitFor();
  assert((await page.locator(".tileWrap").count()) < 40);
  await page.getByLabel("Search assets").fill("texture-9999.png");
  await page.getByText("1 asset", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "10,000 assets: counts, virtual rows, selection, resize, chat target and search passed",
  );
} finally {
  await browser.close();
}
