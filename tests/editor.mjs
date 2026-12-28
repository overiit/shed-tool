import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const content = execFileSync(
  "bun",
  ["build", "tests/editor.tsx", "--target=browser", "--minify"],
  { maxBuffer: 8000000, encoding: "utf8" },
);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const p = await browser.newPage({ viewport: { width: 1110, height: 710 } });
  p.setDefaultTimeout(4000);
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
    for (const name of ["style", "system", "desktop", "surface", "editor"])
      await p.addStyleTag({ path: "src/" + name + ".css" });
    await p.addScriptTag({ content });
  }
  await mount();
  const title = (s) => p.getByTitle(s, { exact: true });
  const source = p.locator(".sourceEditor .cm-content");
  await title("game").click();
  assert.equal(await title("game/chef.gd").count(), 0);
  await p.keyboard.press("ArrowRight");
  await title("game/chef.gd").waitFor();
  await title("game").dragTo(p.locator(".composer"));
  await title("game/menu.html").dragTo(p.locator(".composer"));
  assert.match(
    await p.locator(".composer").textContent(),
    /game\/, game\/menu.html/,
  );
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/explorer.png" });
  await title("game/chef.gd").click();
  await source.getByText("extends", { exact: true }).waitFor();
  await p.evaluate(() => {
    window.db["README.md"] = "Paragraph\n".repeat(300);
  });
  const treeFile = (path) => p.locator(".treeLabel").and(title(path));
  const tab = (path) =>
    p.locator(".sourceTabs").getByTitle(path, { exact: true });
  const scroll = p.locator(".sourceEditor .cm-scroller");
  await treeFile("README.md").click();
  await p.getByLabel("Edit README.md").focus();
  await p.keyboard.press("Control+End");
  await p.keyboard.type("history");
  await p.keyboard.press("ArrowLeft");
  const position = await p.evaluate(() => window.selection());
  await p.waitForFunction(
    () => document.querySelector(".sourceEditor .cm-scroller").scrollTop > 1000,
  );
  const y = await scroll.evaluate((el) => el.scrollTop);
  await tab("game/chef.gd").click();
  await source.getByText("extends", { exact: true }).waitFor();
  await tab("README.md").click();
  await p.getByLabel("Edit README.md").waitFor();
  await p.waitForFunction(
    (top) =>
      Math.abs(
        document.querySelector(".sourceEditor .cm-scroller").scrollTop - top,
      ) < 3,
    y,
  );
  assert.equal(await p.evaluate(() => window.selection()), position);
  await source.focus();
  await p.keyboard.press("Control+z");
  await p.getByText("Saved on disk", { exact: true }).waitFor();
  await p.keyboard.press("Control+y");
  await p.getByText("Unsaved draft", { exact: true }).waitFor();
  await p.evaluate(() => window.flushDrafts());
  assert.match(
    (await p.evaluate(() => window.draft("README.md"))).text,
    /history$/,
  );
  await p.keyboard.press("Control+s");
  await p.getByText("Saved on disk", { exact: true }).waitFor();
  const before = await p.evaluate(() => window.editor.capture());
  const beforeScroll = await scroll.evaluate((el) => el.scrollTop);
  await p.evaluate(() => {
    window.db["README.md"] += " new line";
    window.dispatchEvent(new Event("focus"));
  });
  await source.getByText("history new line", { exact: false }).waitFor();
  assert.deepEqual(await p.evaluate(() => window.editor.capture()), before);
  await p.waitForFunction(
    (top) =>
      Math.abs(
        document.querySelector(".sourceEditor .cm-scroller").scrollTop - top,
      ) < 3,
    beforeScroll,
  );
  await tab("game/chef.gd").click();
  await source.getByText("extends", { exact: true }).waitFor();
  await p.evaluate(() => (window.db["README.md"] = "updated externally"));
  await tab("README.md").click();
  await source.getByText("updated externally").waitFor();
  await source.focus();
  await p.keyboard.press("Control+z");
  await source.getByText("updated externally").waitFor();
  await p.evaluate(() => {
    window.db["README.md"] = "updated on focus";
    window.dispatchEvent(new Event("focus"));
  });
  await source.getByText("updated on focus").waitFor();
  await p.evaluate(() => window.working(true));
  await p.waitForFunction(() => window.busy);
  await p.evaluate(() => {
    window.db["README.md"] = "updated by job";
    window.working(false);
  });
  await source.getByText("updated by job").waitFor();
  await tab("game/chef.gd").click();
  await source.getByText("extends", { exact: true }).waitFor();
  await source.click();
  await p.keyboard.press("Control+End");
  await p.keyboard.press("Enter");
  await p.keyboard.type("var lamp = true");
  await p.keyboard.press("Control+s");
  await p.waitForFunction(() =>
    window.db["game/chef.gd"].includes("\r\nvar lamp"),
  );
  await p.keyboard.press("Control+f");
  await p.locator(".cm-search input[name=search]").waitFor();
  await p.keyboard.press("Escape");
  await p.getByText("Menu", { exact: true }).click({ modifiers: ["Control"] });
  await source.getByText("main", { exact: true }).first().waitFor();
  await p.keyboard.press("Control+Shift+f");
  await p.getByLabel("Search file contents").fill("counter");
  await p.locator(".sourceList button").first().waitFor();
  await p.getByRole("button", { name: "Files", exact: true }).click();
  await title("Find in files (Ctrl+Shift+F)").click();
  await p.waitForFunction(() => window.requests.includes("searchStamp"));
  assert.equal(
    await p.evaluate(
      () => window.requests.filter((r) => r === "searchText").length,
    ),
    1,
  );
  assert.equal(
    await p.getByLabel("Search file contents").inputValue(),
    "counter",
  );
  await p.locator(".sourceList button").first().click();
  await source.getByText("extends", { exact: true }).waitFor();
  await p.keyboard.press("Control+End");
  await p.locator(".sourceList button").first().click();
  const location = await p.evaluate(() => window.editor.capture());
  assert.deepEqual(location, {
    path: "game/chef.gd",
    line: 2,
    column: 4,
    size: 7,
  });
  await p.evaluate(() => window.editor.open("game/menu.html", 1));
  await p.getByLabel("Edit game/menu.html").waitFor();
  await p.evaluate((to) => window.editor.restore("shed", to), location);
  await p.getByLabel("Edit game/chef.gd").waitFor();
  assert.deepEqual(await p.evaluate(() => window.editor.capture()), location);
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/editor.png" });
  await p.keyboard.press("Control+End");
  await p.keyboard.press("ArrowLeft");
  const moved = await p.evaluate(() => window.editor.capture());
  const message = p.getByLabel("Message", { exact: true });
  await p.evaluate(() => window.working(true));
  await p.waitForFunction(() => window.busy);
  await message.focus();
  await p.keyboard.type("keep ");
  await p.evaluate(() => {
    window.db["game/chef.gd"] += "\nvar job_done = true";
    window.working(false);
  });
  await source.getByText("job_done", { exact: false }).waitFor();
  await p.keyboard.type("typing");
  assert.equal(await message.inputValue(), "keep typing");
  assert.deepEqual(await p.evaluate(() => window.editor.capture()), moved);
  await source.focus();
  await p.evaluate(() => {
    window.db["game/chef.gd"] += "\nvar second_refresh = true";
    window.dispatchEvent(new Event("focus"));
  });
  await source.getByText("second_refresh", { exact: false }).waitFor();
  assert(await source.evaluate((node) => document.activeElement === node));
  await p.keyboard.press("Control+End");
  await p.keyboard.type(" # local");
  await p.evaluate(() => {
    window.db["game/chef.gd"] = "external";
    window.dispatchEvent(new Event("focus"));
  });
  await p.getByText("The disk copy changed.", { exact: false }).waitFor();
  await source.getByText("# local").waitFor();
  await p.keyboard.press("Control+s");
  await p.getByText("Changed on disk").waitFor();
  assert.equal(await p.evaluate(() => window.db["game/chef.gd"]), "external");
  await p.getByText("Save a copy").click();
  await p.getByLabel("New file path").fill("game/copy.gd");
  await p.getByRole("button", { name: "Create", exact: true }).click();
  await p.waitForFunction(() => window.db["game/copy.gd"]?.includes("# local"));
  await p.setViewportSize({ width: 460, height: 625 });
  await p.getByText("Menu", { exact: true }).click({ modifiers: ["Control"] });
  await source.getByText("main", { exact: true }).first().waitFor();
  await title("Show files").click();
  await p.getByLabel("Search file contents").waitFor();
  await p.setViewportSize({ width: 1110, height: 710 });
  await p.evaluate(() => window.breakNextSearch());
  await p.getByLabel("Search file contents").fill("many");
  await p.getByText("Temporarily unavailable", { exact: false }).waitFor();
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await p.getByText("500 matching lines", { exact: true }).waitFor();
  await p.locator(".sourceList").evaluate((el) => (el.scrollTop = 1024));
  await p.getByRole("button", { name: "Files", exact: true }).click();
  await p.evaluate(() => window.grow());
  await title("assets").click();
  await title("assets/props").click();
  const tree = p.getByRole("tree");
  await tree.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await title("assets/props/prop-9999.gd").waitFor();
  assert((await p.locator(".treeLabel").count()) < 60);
  const top = await tree.evaluate((el) => el.scrollTop);
  await title("Find in files (Ctrl+Shift+F)").click();
  assert.equal(
    await p.locator(".sourceList").evaluate((el) => el.scrollTop),
    1024,
  );
  await p.getByRole("button", { name: "Files", exact: true }).click();
  assert.equal(await tree.evaluate((el) => el.scrollTop), top);
  await p.getByLabel("Find a file").fill("prop-9999.gd");
  await title("assets/props/prop-9999.gd").waitFor();
  assert.equal(await p.locator(".treeLabel").count(), 3);
  const titles = () =>
    p.locator(".sourceTabs button:first-child").allTextContents();
  const sequence = await titles();
  await p.reload();
  await mount();
  await tab("game/chef.gd").locator("i").waitFor();
  assert.deepEqual(await titles(), sequence);
  await p.getByLabel("Edit game/menu.html").waitFor();
  await p.locator(".sourceTabs").evaluate((el) => {
    for (const name of ["README.md", "game/menu.html"])
      el.querySelector('[title="Close ' + name + '"]').click();
  });
  await tab("README.md").waitFor({ state: "detached" });
  await tab("game/menu.html").waitFor({ state: "detached" });
  await tab("game/chef.gd").waitFor();
  assert.deepEqual(issues, []);
  console.log(
    "Editor save, conflict recovery, references, syntax, file search, content search and narrow layout passed",
  );
} finally {
  await browser.close();
}
