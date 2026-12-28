import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";

const temp = mkdtempSync(join(tmpdir(), "shed-browser-"));
const key = randomUUID();
const errors = [];
const app = createServer((req, res) => {
  if (req.url === "/app.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.end(readFileSync(join(temp, "app.js")));
  } else if (req.url === "/style.css") {
    res.setHeader("Content-Type", "text/css");
    res.end(
      ["style", "system"]
        .map((file) => readFileSync("src/" + file + ".css", "utf8"))
        .join("\n"),
    );
  } else
    res.end(
      '<!doctype html><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/app.js"></script>',
    );
});
async function drained(page) {
  const start = Date.now();
  while (await page.evaluate(() => window.probe.client.pending())) {
    if (Date.now() - start > 7500) throw Error("Outbox did not drain");
    await page.waitForTimeout(40);
  }
}
let server, browser;
try {
  execFileSync("bun", [
    "build",
    "sync/test-view.tsx",
    "--target=browser",
    "--outfile=" + join(temp, "app.js"),
  ]);
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const base = "http://127.0.0.1:" + app.address().port;
  const env = { ...process.env };
  for (const name of Object.keys(env))
    if (name.startsWith("SHED_")) delete env[name];
  const compiled = process.argv.includes("--compiled");
  const executable = join(
    temp,
    process.platform === "win32" ? "shed-sync.exe" : "shed-sync",
  );
  if (compiled)
    execFileSync("bun", [
      "build",
      "--compile",
      "sync/server.ts",
      "--outfile=" + executable,
    ]);
  server = spawn(
    compiled ? executable : "bun",
    compiled ? [] : ["--no-env-file", "sync/server.ts"],
    {
      cwd: compiled ? temp : process.cwd(),
      env: {
        ...env,
        SHED_OWNER_KEY: key,
        SHED_ORIGINS: base,
        SHED_DATA: temp,
        SHED_PORT: "0",
      },
      windowsHide: true,
    },
  );
  server.stderr.on("data", (s) => console.log(s.toString()));
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("Timed out waiting for server.")),
      7000,
    );
    server.stdout.once("data", (line) => {
      clearTimeout(timer);
      resolve(line.toString().trim().split(" at ")[1]);
    });
  });
  assert.ok(url?.startsWith("http://127.0.0.1:"));
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  async function tab() {
    const page = await browser.newPage({
      viewport: { width: 980, height: 850 },
    });
    page.setDefaultTimeout(7500);
    page.on("pageerror", (err) => errors.push(err));
    await page.goto(base);
    return page;
  }
  const alice = await tab(),
    bob = await tab();
  const button = (page, name) =>
    page.getByRole("button", { name, exact: true });
  const connect = async (page, secret, nickname, byInvite = false) => {
    await page.getByLabel("Server address").fill(url);
    const mode = byInvite ? "Invitation code" : "API key";
    await button(page, mode).click();
    await page.getByLabel(mode, { exact: true }).fill(secret);
    await page.getByLabel("Nickname", { exact: true }).fill(nickname);
    assert.ok(await button(page, "Connect").isDisabled());
    await page.getByLabel(/I trust this server/).check();
    await button(page, "Connect").click();
    await page.getByText("Connected", { exact: true }).waitFor();
  };
  if (process.env.SHED_SCREENSHOTS)
    await alice.screenshot({
      path: join(process.env.SHED_SCREENSHOTS, "team-connect.png"),
    });
  await connect(alice, key, "Alice");
  if (process.env.SHED_SCREENSHOTS)
    await alice.screenshot({
      path: join(process.env.SHED_SCREENSHOTS, "team-owner.png"),
    });
  await alice.getByLabel("Member label").fill("Playtester");
  await button(alice, "Create invitation").click();
  const code = await alice.locator("code:visible").innerText();
  await connect(bob, code, "Bob", true);
  assert.equal(await button(bob, "Create invitation").count(), 0);
  const bobConfig = await bob.evaluate(() => window.probe.client.config);
  const aliceConfig = await alice.evaluate(() => window.probe.client.config);
  assert.notEqual(aliceConfig.deviceId, bobConfig.deviceId);
  assert.equal(aliceConfig.projectId, bobConfig.projectId);
  await bob.evaluate(() =>
    window.probe.client.presence({
      branch: "main",
      x: 0.23,
      y: 0.34,
      typing: "private",
      files: ["tray.glb"],
    }),
  );
  await alice.waitForFunction(() => window.probe.peers.length === 1);
  const peer = await alice.evaluate(() => window.probe.peers[0]);
  assert.equal(peer.typing, undefined);
  assert.equal(peer.x, undefined);
  assert.equal(peer.files[0], "tray.glb");
  await bob.evaluate(
    (c) => window.probe.connect({ ...c, shareCursor: true, shareTyping: true }),
    bobConfig,
  );
  await bob.evaluate(() =>
    window.probe.client.presence({
      branch: "main",
      x: 0.25,
      y: 0.5,
      typing: "test",
    }),
  );
  await alice.waitForFunction(() => window.probe.peers[0]?.typing === "test");
  await bob.context().setOffline(true);
  const media = await bob.evaluate(async () => {
    const c = window.probe.client,
      where = { branch: "scene", thread: "review" };
    const { id } = await c.upload(new Blob(["playtest media"]));
    await c.publish(
      "message",
      {
        id: "m1",
        title: "Playtest",
        role: "user",
        events: [],
        files: [{ hash: id, name: "test.webm" }],
        text: "Check this",
      },
      where,
    );
    await c.publish(
      "entry",
      {
        id: "e1",
        title: "Review scene",
        body: "a".repeat(40),
        updated: Date.now(),
        files: [],
        type: "handoff",
        thread: "review",
        branch: "scene",
      },
      where,
    );
    return id;
  });
  assert.equal(await bob.evaluate(() => window.probe.client.pending()), 3);
  await bob.evaluate(() => window.probe.client.stop());
  await bob.context().setOffline(false);
  await bob.reload();
  await bob.waitForFunction(() => !!window.probe?.connect);
  await bob.context().setOffline(true);
  await bob.evaluate((c) => window.probe.connect(c), bobConfig);
  assert.equal(await bob.evaluate(() => window.probe.client.pending()), 3);
  await bob.context().setOffline(false);
  await alice.waitForFunction(() => window.probe.events.length === 2);
  await bob.getByText("Shared project", { exact: true }).waitFor();
  const text = await alice.evaluate(
    async (id) => (await window.probe.client.download(id)).text(),
    media,
  );
  assert.equal(text, "playtest media");
  await drained(bob);
  let attempts = 0;
  await bob.route("**/events", async (route) => {
    if (route.request().method() === "POST" && attempts++ === 0) {
      await route.fetch();
      await route.abort();
    } else await route.continue();
  });
  await bob.evaluate(() =>
    window.probe.client.publish(
      "task",
      { text: "Replay once" },
      { branch: "scene" },
    ),
  );
  await alice.waitForFunction(() => window.probe.events.length === 3);
  await drained(bob);
  assert.equal(attempts, 2);
  await alice.reload();
  await alice.waitForFunction(() => !!window.probe?.connect);
  await alice.evaluate((c) => window.probe.connect(c, 1), aliceConfig);
  await alice.waitForFunction(() => window.probe.events.length === 2);
  assert.deepEqual(
    await alice.evaluate(() => window.probe.events.map((e) => e.seq)),
    [2, 3],
  );
  const first = await tab(),
    second = await tab();
  await Promise.all([
    first.evaluate((c) => window.probe.workspace(c), aliceConfig),
    second.evaluate((c) => window.probe.workspace(c), bobConfig),
  ]);
  await Promise.all(
    [first, second].map((p) =>
      p.waitForFunction(
        () =>
          window.ws.p.lastSeq === 3 &&
          !!window.ws.p.messages[0]?.attachments[0],
      ),
    ),
  );
  assert.equal(await second.evaluate(() => window.ws.p.messages.length), 1);
  let downloads = 0;
  let releaseMedia;
  const gateMedia = new Promise((resolve) => {
    releaseMedia = resolve;
  });
  await second.route("**/files/*", async (route) => {
    if (route.request().method() === "GET" && downloads++ === 0)
      await route.abort();
    else {
      await gateMedia;
      await route.continue();
    }
  });
  await first.evaluate(async () => {
    const w = window.ws;
    const chat = {
      ...window.probe.newChat("lighting"),
      title: "Restaurant",
      id: "scene-1",
      draft: "never send this",
    };
    w.p.chats.push(chat);
    const file = new File(["frame"], "frame.png", { type: "image/png" });
    w.p.messages.push({
      id: "old",
      thread: chat.id,
      role: "user",
      author: "You",
      branch: chat.branch,
      at: 1,
      text: "Check this light",
      attachments: [
        {
          name: file.name,
          source: "art/lighting/frame.png",
          file,
          url: URL.createObjectURL(file),
          mark: { label: "Light", x: 0.25, y: 0.5 },
        },
      ],
      events: [],
    });
    w.p.messages.push({
      id: "answer",
      thread: chat.id,
      role: "assistant",
      author: "Codex",
      branch: chat.branch,
      at: 2,
      text: "Completed",
      state: "done",
      checkpoint: "private",
      attachments: [],
      events: [{ id: "click", type: "tool", text: "Read scene" }],
    });
    const row = {
      id: "revision",
      type: "handoff",
      title: chat.title,
      branch: chat.branch,
      thread: chat.id,
      body: "b".repeat(40),
      attachments: [],
    };
    w.edit(row);
    w.edit(row);
  });
  await second.waitForFunction(() => window.ws.p.lastSeq >= 7);
  assert.equal(
    await second.evaluate(() => window.ws.p.messages[1].attachments.length),
    0,
  );
  releaseMedia();
  await second.waitForFunction(
    () => window.ws.p.messages[1].attachments.length === 1,
  );
  assert.equal(downloads, 2);
  assert.deepEqual(
    await second.evaluate(async () => {
      const p = window.ws.p;
      const [m, a] = p.messages.filter((m) => m.thread === "scene-1");
      const f = m.attachments[0];
      return [
        p.messages.length,
        p.entries.length,
        m.author,
        await f.file.text(),
        f.file.type,
        f.source,
        f.mark.label,
        a.author,
        a.events[0].text,
        a.checkpoint ?? "",
        p.chats.at(-1).draft,
        p.lastSeq,
      ];
    }),
    [
      3,
      2,
      "Alice",
      "frame",
      "image/png",
      "art/lighting/frame.png",
      "Light",
      "Codex",
      "Read scene",
      "",
      "",
      7,
    ],
  );
  await second.evaluate(async () => {
    const w = window.ws;
    w.comment(w.p.chats.at(-1), "answer", "Looks good");
    await w.flush();
  });
  await first.waitForFunction(() =>
    window.ws.p.messages.some(
      (m) =>
        m.role === "comment" && m.parent === "answer" && m.author === "Bob",
    ),
  );
  await second.evaluate(async () => {
    window.ws.client.stop();
    await window.ws.flush();
  });
  await first.evaluate(async () => {
    const w = window.ws;
    await w.client.publish(
      "message",
      {
        id: "malformed",
        title: "Bad message",
        role: "assistant",
        files: [],
        text: "Skip this",
        events: [{ type: { invalid: true }, text: "bad" }],
      },
      { branch: "lighting", thread: "scene-1" },
    );
    w.edit({
      id: "task",
      type: "task",
      title: "Check the frame",
      body: "",
      attachments: [],
    });
  });
  await first.waitForFunction(() => window.ws.p.lastSeq === 10);
  await second.reload();
  await second.waitForFunction(() => !!window.probe?.workspace);
  await second.evaluate((c) => window.probe.workspace(c), bobConfig);
  await second.waitForFunction(() => window.ws.p.lastSeq === 10);
  assert.deepEqual(
    await second.evaluate(() => [
      window.ws.p.messages.length,
      window.ws.p.entries.at(-1).id,
      window.probe.notices,
    ]),
    [4, "task", ["Skipped invalid sync update 9"]],
  );
  assert.equal(downloads, 2);
  await second.evaluate(async () => {
    window.ws.client.stop();
    await window.ws.flush();
  });
  await second.reload();
  await second.waitForFunction(() => !!window.probe?.workspace);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  await second.route("**/v1/session", async (route) => {
    await gate;
    await route.continue();
  });
  const started = second.evaluate((c) => window.probe.workspace(c), bobConfig);
  await second.waitForFunction(() => !!window.ws);
  await second.evaluate(() =>
    window.ws.edit({
      id: "during-resume",
      type: "task",
      title: "Resume test",
      body: "",
      attachments: [],
    }),
  );
  release();
  await started;
  await first.waitForFunction(() =>
    window.ws.p.entries.some((e) => e.id === "during-resume"),
  );
  await second.route(
    "**/files/" + media,
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, status: 404, body: "{}" });
    },
    { times: 1 },
  );
  await first.evaluate(async (hash) => {
    const client = window.ws.client;
    const location = { branch: "lighting", thread: "scene-1" };
    await client.publish(
      "entry",
      {
        type: "doc",
        id: "missing",
        title: "Clip",
        body: "Media",
        files: [{ hash, name: "clip.webm" }],
        updated: Date.now(),
      },
      location,
    );
    const message = {
      role: "assistant",
      author: "Claude Code",
      id: "progress",
      title: "Lighting",
      text: "Read",
      events: [],
      files: [],
      state: "working",
    };
    await client.publish("message", message, location);
    await client.publish(
      "message",
      {
        ...message,
        text: " scene",
        append: true,
        events: [{ type: "tool", text: "Read file" }],
      },
      location,
    );
  }, media);
  await second.waitForFunction(
    () =>
      window.ws.p.messages.at(-1)?.text === "Read scene" &&
      window.probe.notices.some((s) => s.includes("clip.webm")),
  );
  assert.equal(
    await second.evaluate(() => window.ws.p.messages.at(-1).events.length),
    1,
  );
  await second.evaluate((c) => window.ws.connect(c), bobConfig);
  await second.waitForFunction(
    () =>
      window.ws.p.entries.find((e) => e.id === "missing")?.attachments
        .length === 1,
  );
  await button(alice, "Revoke").click();
  await button(alice, "Confirm revoke").click();
  await bob.getByText("Invalid or revoked key.", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Passed browser sync: invitation, consent, presence privacy, offline media, replay, deduplication, handoff, attachment retry, workspace resume, comments, malformed updates and revocation.",
  );
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  app.close();
  rmSync(temp, { recursive: true, force: true });
}
