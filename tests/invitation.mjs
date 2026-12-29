import { chromium } from "playwright";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "shed-welcome-"));
const owner = randomUUID();
const server = spawn("bun", ["sync/server.ts"], {
  env: {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("SHED_")),
    ),
    SHED_DATA: root,
    SHED_OWNER_KEY: owner,
    SHED_PORT: "0",
  },
  stdio: ["ignore", "pipe", "inherit"],
  windowsHide: true,
});
const exit = once(server, "exit");
let browser;
try {
  const [line] = await Promise.race([
    once(createInterface({ input: server.stdout }), "line", {
      signal: AbortSignal.timeout(10000),
    }),
    exit.then(() => {
      throw Error("Server failed to start");
    }),
  ]);
  const url = new URL(line.split(" at ")[1]);
  const id = randomUUID();
  const secret = randomUUID();
  const invite = url.origin + "/p/" + id + "#invite=" + secret;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const p = await browser.newPage({ viewport: { width: 1080, height: 740 } });
  p.setDefaultTimeout(5000);
  const requests = [];
  p.on("request", (r) => requests.push(r.url()));
  await p.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          if (window.blocked) throw Error("Clipboard unavailable");
          window.copied = text;
        },
      },
    }),
  );
  const response = await p.goto(invite);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()["cache-control"], "no-store");
  assert(!(await response.text()).includes(owner));
  assert(await p.locator("#owner").isHidden());
  assert.equal(response.headers()["referrer-policy"], "no-referrer");
  assert.match(
    response.headers()["content-security-policy"],
    /frame-ancestors 'none'/,
  );
  await p.getByRole("button", { name: "Copy test link" }).click();
  assert.equal(await p.evaluate(() => window.copied), invite);
  assert.equal(
    await p.evaluate(() =>
      document.body.innerText.includes(location.hash.slice(8)),
    ),
    false,
  );
  assert.deepEqual(requests, [invite.split("#")[0]]);
  await p.reload();
  await p.getByText("Join a Shed server").waitFor();
  assert(await p.locator("#firstProject").isVisible());
  await p.getByText(/Members can view and update every project/).waitFor();
  await p.getByText(/Test link for this computer only/).waitFor();
  await p.screenshot({ path: ".context/screens/invitation.png" });
  await p.setViewportSize({ width: 360, height: 720 });
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await p.screenshot({ path: ".context/screens/invitation-small.png" });
  await p.evaluate(() => (window.blocked = true));
  await p.getByRole("button", { name: "Copy test link" }).click();
  await p.getByText(/Select the full link/).waitFor();
  await p.evaluate(() => (location.hash = "invite=partial"));
  await p.getByText("Check your invitation").waitFor();
  assert(await p.locator("button").isHidden());
  await p.goto(url.href);
  assert(await p.locator("#invite").isHidden());
  assert.equal(await p.locator("#owner>li").count(), 3);
  assert.equal(await p.locator("input,form").count(), 0);
  await p.getByText(/This address only works/).waitFor();
  await p.setViewportSize({ width: 320, height: 680 });
  await p.getByText("Command line or local desktop").click();
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await p.screenshot({
    path: ".context/screens/server-local.png",
    fullPage: true,
  });
  await p.getByText("Copy server address").click();
  assert.equal(await p.evaluate(() => window.copied), url.origin);
  await p.evaluate(() => (navigator.clipboard.writeText = undefined));
  await p.getByText("Copy server address").click();
  await p.getByText(/Copy the server address shown/).waitFor();
  assert.equal(await p.locator("#server").innerText(), url.origin);
  const home = await (await fetch(url.origin)).text();
  const hosted = "https://sync.example.org";
  await p.route("**://sync.example.org/**", (r) =>
    r.fulfill({ contentType: "text/html", body: home }),
  );
  await p.goto(hosted + "/p/" + id + "#invite=" + secret);
  await p.getByText(/Members can view and update every project/).waitFor();
  await p.getByRole("button", { name: "Copy invitation link" }).click();
  assert(await p.evaluate(() => window.copied === location.href));
  assert(
    !(await p.evaluate(() =>
      document.body.innerText.includes(location.hash.slice(8)),
    )),
  );
  await p.goto(hosted + "/?ignored=private");
  await p.getByText("Copy server address").click();
  assert.equal(await p.evaluate(() => window.copied), hosted);
  await p.goto(hosted);
  await p.getByText("Coolify or Docker").click();
  await p.getByText("cat /data/owner.key; echo").waitFor();
  await p.setViewportSize({ width: 375, height: 720 });
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await p.screenshot({
    path: ".context/screens/server-mobile.png",
    fullPage: true,
  });
  await p.setViewportSize({ width: 1160, height: 850 });
  await p.screenshot({
    path: ".context/screens/server-coolify.png",
    fullPage: true,
  });
  await p.getByText("Coolify or Docker").click();
  await p.screenshot({
    path: ".context/screens/server-home.png",
    fullPage: true,
  });
  await p.route("**://127.0.0.2/**", (r) =>
    r.fulfill({ contentType: "text/html", body: home }),
  );
  await p.goto("https://127.0.0.2/#invite=" + secret);
  await p.getByRole("button", { name: "Copy test link" }).waitFor();
  await p.goto("http://127.0.0.2/#invite=" + secret);
  await p.getByText("Use a secure address").waitFor();
  await p.goto("http://sync.example.org/");
  await p.getByText("Use a secure address").waitFor();
  assert(await p.locator("button").isHidden());
  assert(await p.locator("#owner").isHidden());
  const head = await fetch(url.origin + "/p/" + id + "/", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  await p.goto(url.origin + "/#invite=" + secret);
  await p.reload();
  assert(await p.locator("#firstProject").isHidden());
  await p.getByRole("button", { name: "Copy test link" }).click();
  assert.equal(
    await p.evaluate(() => window.copied),
    url.origin + "#invite=" + secret,
  );
  const health = await fetch(url.origin + "/v1/version");
  assert.equal(health.status, 200);
  assert.equal((await fetch(url.origin + "/v1/unrecognized")).status, 401);
  assert.equal((await fetch(url.origin, { method: "POST" })).status, 404);
  console.log(
    "Server home, invitation privacy, small screens and API routing passed",
  );
} finally {
  await browser?.close();
  server.kill();
  await exit;
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
