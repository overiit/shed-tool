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
  for (const name of ["style", "system", "desktop", "surface", "editor"])
    await p.addStyleTag({ path: "src/" + name + ".css" });
  await p.addScriptTag({ content });
  const title = (s) => p.getByTitle(s, { exact: true });
  const source = p.locator(".sourceEditor .cm-content");
  await title("game/chef.gd").click();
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
  await p.locator(".sourceList button").first().click();
  await source.getByText("extends", { exact: true }).waitFor();
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/editor.png" });
  await p.keyboard.press("Control+End");
  await p.keyboard.type(" # local");
  await p.evaluate(() => {
    window.db["game/chef.gd"] = "external";
  });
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
  assert.deepEqual(issues, []);
  console.log(
    "Editor save, conflict recovery, references, syntax, file search, content search and narrow layout passed",
  );
} finally {
  await browser.close();
}
