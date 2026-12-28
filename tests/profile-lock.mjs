import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { chromium } from "playwright";

const script = execFileSync(
  "bun",
  ["build", "src/main.tsx", "--target=browser", "--minify"],
  {
    maxBuffer: 16 * 1024 * 1024,
  },
);
const server = createServer((request, response) => {
  if (request.url === "/app.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end(script);
  } else if (request.url === "/") {
    response.setHeader("Content-Type", "text/html");
    response.end(
      '<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>',
    );
  } else {
    response.writeHead(204).end();
  }
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const shared = await browser.newContext();
  const other = await browser.newContext();
  const errors = [];
  async function open(context, unsupported = false) {
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));
    if (unsupported)
      await page.addInitScript(() =>
        Object.defineProperty(navigator, "locks", { value: undefined }),
      );
    await page.goto(url);
    return page;
  }
  const owner = await open(shared);
  await owner.getByRole("heading", { name: "Welcome to Shed" }).waitFor();
  const abandoned = await open(shared);
  const queued = await open(shared);
  for (const page of [abandoned, queued]) {
    await page.getByText("Shed is already open").waitFor();
    assert.equal(await page.getByLabel("Commercial license").count(), 0);
  }
  await abandoned.close();
  const isolated = await open(other);
  await isolated.getByRole("heading", { name: "Welcome to Shed" }).waitFor();
  await owner.getByRole("checkbox").check();
  await owner.getByRole("button", { name: "Continue", exact: true }).click();
  await owner.getByLabel("Project folder").waitFor();
  assert.equal(await queued.getByLabel("Project folder").count(), 0);
  await owner.close();
  await queued.getByLabel("Project folder").waitFor();
  await queued.reload();
  await queued.getByLabel("Project folder").waitFor();
  assert.equal(
    await isolated.evaluate(() => localStorage.getItem("shed.mode")),
    null,
  );
  const unsupported = await open(shared, true);
  await unsupported.getByText("Unable to open this profile safely").waitFor();
  assert.equal(await unsupported.getByLabel("Project folder").count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "Profile lock passed: exclusion, queue cancellation, automatic transfer, independent storage, reload and unavailable locks.",
  );
} finally {
  await browser.close();
  server.close();
}
