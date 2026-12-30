import { browserFixture } from "./browser-fixture.mjs";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("github-browser", async (p, open) => {
  const click = (page, name) =>
    page.getByRole("button", { name, exact: true }).click();
  await click(p, "Create PR");
  const next = p.getByRole("button", { name: "Continue on GitHub" });
  await next.waitFor();
  const title = p.getByLabel("Pull request title");
  assert.equal(await title.inputValue(), "Improve the oven");
  const body = p.getByLabel("Description");
  await p.waitForFunction(() =>
    document.querySelector("textarea")?.value.includes("Set timer"),
  );
  assert.match(await body.inputValue(), /2 files changed/);
  await p.screenshot({
    path: ".context/screens/pr-browser.png",
    clip: { x: 350, y: 60, width: 740, height: 810 },
  });
  await title.fill("Dishes & pots #2");
  await next.click();
  await p.waitForFunction(() => window.opened.length === 1);
  const url = new URL(await p.evaluate(() => window.opened[0]));
  assert.equal(
    url.origin + url.pathname,
    "https://github.com/studio/cook/compare/main...feature/oven%232",
  );
  assert.equal(url.searchParams.get("title"), "Dishes & pots #2");
  assert.equal(url.searchParams.get("quick_pull"), "1");
  assert.match(url.searchParams.get("body"), /Set timer & serve/);
  assert.equal(
    await p.evaluate(() => window.requests.some((r) => r.op === "createPr")),
    false,
  );
  const fork = await open(() => {
    window.fork = true;
  });
  await click(fork, "Create PR");
  await fork.getByLabel("Target repository").selectOption("upstream");
  await click(fork, "Continue on GitHub");
  await fork.waitForFunction(() => window.opened.length === 1);
  assert.match(
    await fork.evaluate(() => window.opened[0]),
    /^https:\/\/github\.com\/team\/cook\/compare\/main\.\.\.studio:kitchen\/oven\?/,
  );
  const signed = await open(() => (window.signedIn = true));
  await click(signed, "Create PR");
  await signed.getByLabel("Description").fill("Ready to review");
  await signed.locator("dialog button.primary").click();
  await signed.waitForFunction(() =>
    window.requests.find((r) => r.op === "createPr"),
  );
  await signed.waitForFunction(
    () => window.activity === "Created PR from feature/oven#2 into main",
  );
  const args = await signed.evaluate(
    () => window.requests.find((r) => r.op === "createPr").args,
  );
  assert.equal(args.body, "Ready to review");
  assert.equal(args.base, "main");
  assert.equal(args.branch, "feature/oven#2");
  const posted = await open(() => {
    window.signedIn = true;
    window.published = true;
  });
  await posted.getByRole("button", { name: "Merge PR" }).waitFor();
  await posted.getByTitle("Git quick actions").click();
  await click(posted, "Open PR #32");
  assert.deepEqual(await posted.evaluate(() => window.opened), [
    "https://github.com/studio/cook/pull/32",
  ]);
});
