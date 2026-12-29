import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const content = execFileSync(
  "bun",
  ["build", "tests/replies.tsx", "--target=browser", "--minify"],
  { maxBuffer: 8000000, encoding: "utf8" },
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await browser.newPage({ viewport: { width: 870, height: 740 } });
  p.setDefaultTimeout(5000);
  const issues = [];
  p.on("pageerror", (err) => issues.push(String(err)));
  await p.route("http://127.0.0.1/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<!DOCTYPE html><div id="root"></div>',
    }),
  );
  await p.goto("http://127.0.0.1/");
  await p.route("https://test.invalid/**", (route) => {
    issues.push(route.request().url());
    return route.abort();
  });
  for (const name of ["style", "system", "desktop", "response"])
    await p.addStyleTag({ path: "src/" + name + ".css" });
  await p.addScriptTag({ content });
  const text = p.getByLabel("Message", { exact: true });
  await p.locator(".replyGraph").waitFor();
  await p.locator(".replyChart").nth(1).waitFor();
  assert.equal(await p.locator(".replyGraph line").count(), 2);
  await p.locator(".modelview canvas").nth(1).waitFor();
  assert(
    await p
      .locator('canvas[aria-label="Drawing"]')
      .evaluate(
        (el) => el.getContext("2d").getImageData(80, 80, 1, 1).data[3] > 0,
      ),
  );
  const frame = p.frameLocator('iframe[title="HTML preview"]');
  await frame.getByText("Preview").waitFor();
  assert.equal(await frame.locator("script,img,iframe,[onclick]").count(), 0);
  assert.equal(
    await p.locator('iframe[title="HTML preview"]').getAttribute("sandbox"),
    "",
  );
  await text.press("Tab");
  assert.equal(await text.inputValue(), "can we check nighttime too?");
  await p.getByLabel("Mood").selectOption("Night");
  await p.getByText("Add choices to chat").click();
  assert.match(await text.inputValue(), /Mood = Night/);
  await p.locator(".replyOptions input").first().check();
  await p.locator(".replyOptions input").last().check();
  await p.getByText("Plan in new workspace").click();
  assert.match(
    await p.locator("section > output").textContent(),
    /dining room[\s\S]*patio/,
  );
  assert.equal(
    await p.locator("pre code").textContent(),
    "SHED_ACTION: hidden | should stay code",
  );
  await p.getByText("Review Build on Mac").click();
  assert.equal(
    await p.locator("section > output").textContent(),
    "Mac / Build",
  );
  const headers = await p.evaluate(() => window.serverHeaders);
  const version = await p.evaluate(() => window.VERSION);
  await p.route("**/v1/version", (r) => r.fulfill({ headers, json: version }));
  await p.route("**/v1/runners/status", (r) =>
    r.fulfill({
      headers,
      json: {
        state: "failed",
        events: [],
        after: 0,
        more: false,
        result: { error: "Build stopped", patch: "YWJj" },
      },
    }),
  );
  assert.deepEqual(await p.evaluate(() => window.recover()), ["failed", 1, 1]);
  let paired = true;
  await p.route("**/v1/runners", (r) =>
    r.fulfill({
      headers,
      json: paired
        ? [
            {
              id: "test",
              name: "Mac",
              platform: "darwin / arm64",
              approved: true,
              online: true,
              actions: ["Build"],
              scope: "actions",
            },
          ]
        : [],
    }),
  );
  let submissions = 0;
  await p.route("**/v1/runners/submit", (r) => {
    submissions++;
    return r.fulfill({ headers, json: {} });
  });
  await p.evaluate(() => (document.body.dataset.failSave = "1"));
  await assert.rejects(
    p.evaluate(() => window.recover(true)),
    /Save failed/,
  );
  assert.equal(submissions, 0);
  await p.evaluate(() => delete document.body.dataset.failSave);
  assert.deepEqual(await p.evaluate(() => window.recover(true)), [
    "failed",
    1,
    0,
  ]);
  await p.route("**/v1/runners/status", (r) =>
    r.fulfill({
      headers,
      json: {
        state: "done",
        events: [],
        after: 0,
        more: false,
        result: { patch: "YWJj" },
      },
    }),
  );
  assert.deepEqual(await p.evaluate(() => window.recover(true)), [
    "done",
    0,
    0,
  ]);
  paired = false;
  await assert.rejects(
    p.evaluate(() => window.recover(true)),
    /Runner unavailable/,
  );
  assert.deepEqual(issues, []);
  console.log(
    "Visuals, HTML isolation, actions, workspace options and suggestion acceptance passed",
  );
} finally {
  await browser.close();
}
