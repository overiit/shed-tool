import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const content = execFileSync(
  "bun",
  ["build", "tests/labels.tsx", "--target=browser", "--minify"],
  { maxBuffer: 8000000, encoding: "utf8" },
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await browser.newPage({ viewport: { width: 1430, height: 950 } });
  p.setDefaultTimeout(4500);
  const issues = [];
  p.on("pageerror", (err) => {
    issues.push(String(err));
    console.error(err);
  });
  await p.route("http://127.0.0.1/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<!DOCTYPE html><div id="root"></div>',
    }),
  );
  await p.goto("http://127.0.0.1/");
  async function mount() {
    for (const name of [
      "style",
      "system",
      "desktop",
      "surface",
      "response",
      "assets",
    ])
      await p.addStyleTag({ path: "src/" + name + ".css" });
    await p.addScriptTag({ content });
  }
  await mount();
  const title = (s) => p.getByTitle(s, { exact: true });
  const btn = (s) => p.getByRole("button", { name: s, exact: true });
  await title("Collapse game").click();
  assert.equal(await title("game/art").count(), 0);
  await title("Expand game").click();
  await title("game/art").click();
  const tile = p.locator('.shelfTile[title="game/art/potato.obj"]');
  await tile.click();
  const field = p.getByLabel("Tags and attributes", { exact: true });
  await field.fill("color: red");
  await field.press("Enter");
  await title("Search color: red").waitFor();
  await p.locator(".tagEdit .tagSuggest").click();
  const composer = p.getByLabel("Message", { exact: true });
  assert.match(await composer.inputValue(), /shed-tags/);
  assert.equal(await p.getByText("hidden", { exact: true }).count(), 0);
  await p.locator(".reviewTags label").nth(1).click();
  const publish = p.locator(".reviewTags label input").last();
  assert(!(await publish.isChecked()));
  await publish.check();
  await btn("Apply to 1 asset").click();
  assert.match(await p.locator("output").textContent(), /food/);
  assert.doesNotMatch(
    await p.locator("output").textContent(),
    /gold|crockery|hidden/,
  );
  await title("Search color: red").waitFor();
  const search = p.getByLabel("Search assets");
  await search.fill("tag:food attr:type=vegetable ext:obj");
  await p.getByText("1 asset", { exact: true }).waitFor();
  await composer.fill("");
  await tile.dragTo(composer);
  await p.locator(".draftFile .modelThumb img").waitFor();
  await title("Attach files").click();
  await btn("From repository").click();
  const files = p.getByLabel("Search worktree files");
  await files.fill("path:logic type:file ext:gd");
  await p
    .locator(".pickerPreview .fileContents")
    .getByText("Score test")
    .waitFor();
  const shot = (name) =>
    process.env.SHOTS
      ? p.screenshot({ path: process.env.SHOTS + "/" + name + ".png" })
      : null;
  await shot("files");
  await p.setViewportSize({ width: 440, height: 540 });
  await title("Preview game/logic/score.gd").click();
  await btn("Select file").click();
  await shot("files-small");
  assert(
    await p
      .locator(".repoPicker footer")
      .evaluate(
        (f) =>
          f.scrollWidth === f.clientWidth &&
          f.getBoundingClientRect().bottom <= innerHeight,
      ),
  );
  await btn("Attach / 1").click();
  await p.setViewportSize({ width: 1430, height: 950 });
  await title("Attach files").click();
  await btn("From repository").click();
  await files.fill("type:model tag:food");
  const from = await title("Preview game/art/potato.obj").boundingBox(),
    to = await composer.boundingBox();
  await p.mouse.move(from.x + 50, from.y + 20);
  await p.mouse.down();
  await p.mouse.move(from.x + 100, from.y + 20, { steps: 10 });
  await p.locator(".fileDragging").waitFor();
  await p.mouse.move(to.x + 20, to.y + 10, { steps: 15 });
  await p.mouse.up();
  await p.locator(".repoPicker").waitFor({ state: "detached" });
  assert.equal(await p.locator(".draftFile").count(), 3);
  await title("Search food").scrollIntoViewIfNeeded();
  await shot("tags");
  await p.reload();
  await mount();
  await search.fill("tag:food");
  await title("Search color: red").waitFor();
  await field.fill("food group: root vegetables");
  await field.press("Enter");
  await title("Search food group: root vegetables").click();
  await p.getByText("1 asset", { exact: true }).waitFor();
  await search.clear();
  await tile.click();
  await title("Remove food group: root vegetables").click();
  await title("Search food group: root vegetables").waitFor({
    state: "detached",
  });
  await composer.fill("Look at @tag:food");
  await p.locator(".refMenu .modelThumb img").waitFor();
  assert.equal(await p.locator(".refMenu [role=option]").count(), 1);
  assert.deepEqual(issues, []);
  console.log(
    "Labels, AI review and docs, folders, model thumbnails, search, responsive previews and composer drag passed",
  );
} finally {
  await browser.close();
}
