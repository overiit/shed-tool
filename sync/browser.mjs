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
const bucketSecret = randomUUID();
const objects = new Map();
const errors = [];
const app = createServer((req, res) => {
  if (req.url.startsWith("/test-store/")) {
    if (!req.headers.authorization) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === "PUT") {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        objects.set(req.url, Buffer.concat(chunks));
        res.writeHead(200).end();
      });
    } else if (req.method === "DELETE") {
      objects.delete(req.url);
      res.writeHead(204).end();
    } else if (objects.has(req.url))
      res.writeHead(200).end(objects.get(req.url));
    else res.writeHead(404).end();
  } else if (req.url === "/app.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.end(readFileSync(join(temp, "app.js")));
  } else if (req.url === "/style.css") {
    res.setHeader("Content-Type", "text/css");
    res.end(
      ["style", "system", "git", "compare", "desktop", "surface", "response"]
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
  while (
    await page.evaluate(() =>
      (window.ws?.client || window.probe.client).pending(),
    )
  ) {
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
        SHED_ALLOW_LOCAL_S3: "1",
      },
      windowsHide: true,
    },
  );
  for (const stream of [server.stdout, server.stderr]) {
    let tail = "";
    stream.on("data", (s) => {
      tail += s.toString();
      if (tail.includes(bucketSecret))
        errors.push("Storage secret exposed in server diagnostics");
      tail = tail.slice(1 - bucketSecret.length);
    });
  }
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
    assert.equal(await page.getByLabel("Server address").count(), 0);
    await button(page, "Open Server projects").click();
    await page.getByLabel("Server address").fill(url);
    const mode = byInvite ? "Invitation code" : "API key";
    await button(page, mode).click();
    await page.getByLabel("Nickname", { exact: true }).fill(nickname);
    const submit = button(
      page,
      byInvite ? "Accept invitation" : "Connect server",
    );
    assert.ok(await submit.isDisabled());
    await page.getByLabel(mode, { exact: true }).fill(secret);
    await submit.click();
    await page.getByText("Connected", { exact: true }).waitFor();
  };
  if (process.env.SHED_SCREENSHOTS)
    await alice.screenshot({
      path: join(process.env.SHED_SCREENSHOTS, "team-connect.png"),
    });
  await connect(alice, key, "Alice");
  await alice.getByText(/Server .*Compatible \(protocol/).waitFor();
  await alice.getByText(/No hosted bucket connected/).waitFor();
  if (process.env.SHED_SCREENSHOTS)
    await alice.screenshot({
      path: join(process.env.SHED_SCREENSHOTS, "team-owner.png"),
    });
  await alice.getByLabel("Member label").fill("Playtester");
  await button(alice, "Test on this computer").click();
  await button(alice, "Create test invitation").click();
  await alice.getByText("Other ways to join").click();
  const code = await alice.locator(".inviteMember code").last().innerText();
  await button(alice, "Done").click();
  await connect(bob, code, "Bob", true);
  assert.equal(await button(bob, "Create invitation").count(), 0);
  assert.equal(await button(bob, "Connect S3 or R2").count(), 0);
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
  assert.equal(peer.files, undefined);
  await bob.evaluate(
    (c) =>
      window.probe.connect({
        ...c,
        shareCursor: true,
        shareTyping: true,
        shareFilenames: true,
      }),
    bobConfig,
  );
  await bob.evaluate(() =>
    window.probe.client.presence({
      branch: "main",
      x: 0.25,
      y: 0.5,
      typing: "test",
      files: ["tray.glb"],
    }),
  );
  await alice.waitForFunction(() => window.probe.peers[0]?.typing === "test");
  assert.equal(
    await alice.evaluate(() => window.probe.peers[0].files[0]),
    "tray.glb",
  );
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
  await bob.route("**/v1/version", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        "x-shed-min-protocol": "2",
        "x-shed-protocol": "2",
        "x-shed-version": "2.0.0",
      },
      json: { release: "2.0.0", minimum: 2, protocol: 2 },
    });
  });
  await bob.context().setOffline(false);
  await bob.getByText(/Protocol mismatch/).waitFor();
  assert.equal(await bob.evaluate(() => window.probe.client.pending()), 3);
  assert.equal(
    await bob.evaluate(async () => (await window.probe.client.failed()).length),
    0,
  );
  assert.equal(await alice.evaluate(() => window.probe.events.length), 0);
  await bob.unroute("**/v1/version");
  await alice.waitForFunction(() => window.probe.events.length === 2);
  await bob.getByText("Kitchen", { exact: true }).waitFor();
  const text = await alice.evaluate(
    async (id) => (await window.probe.client.download(id)).text(),
    media,
  );
  assert.equal(text, "playtest media");
  await alice.getByText("Attachment storage", { exact: true }).click();
  await button(alice, "Connect S3 or R2").click();
  if (process.env.SHED_SCREENSHOTS)
    await alice.screenshot({
      path: join(process.env.SHED_SCREENSHOTS, "team-storage.png"),
    });
  await alice.getByLabel("S3 endpoint").fill(base);
  await alice.getByLabel("Bucket name").fill("test-store");
  await alice.getByLabel("Access key ID").fill("member");
  await alice.getByLabel("Secret access key").fill(bucketSecret);
  await button(alice, "Verify and connect").click();
  await alice.getByText(/Connected to test-store/).waitFor();
  const memberStorage = await bob.evaluate(() => window.probe.client.storage());
  assert.equal(memberStorage.active, "local");
  assert.equal(memberStorage.remote.accessKeyId, "member");
  assert.ok(!JSON.stringify(memberStorage).includes(bucketSecret));
  assert.ok(
    !(await alice.evaluate(
      (k) =>
        document.body.innerHTML.includes(k) ||
        JSON.stringify(localStorage).includes(k),
      bucketSecret,
    )),
  );
  await button(alice, "Migrate to hosted bucket").click();
  await button(alice, "Continue").click();
  await alice.getByText("test-store", { exact: true }).waitFor();
  assert.equal(objects.size, 1);
  assert.equal(
    await bob.evaluate(
      async (id) => (await window.probe.client.download(id)).text(),
      media,
    ),
    "playtest media",
  );
  await button(alice, "Migrate to local server").click();
  await button(alice, "Continue").click();
  await alice.getByText("Local S3", { exact: true }).waitFor();
  await button(alice, "Disconnect bucket").click();
  await button(alice, "Continue").click();
  await alice.getByText(/No hosted bucket connected/).waitFor();
  assert.equal(objects.size, 1);
  await alice.getByText("Attachment storage", { exact: true }).click();
  await alice.getByText("Server diagnostics", { exact: true }).click();
  await button(alice, "Run diagnostics").click();
  await alice.getByText(/Write and read passed/).waitFor();
  await alice.getByText(/Project verified/).waitFor();
  await alice.getByText("Share a playtest", { exact: true }).click();
  const zip = Buffer.concat([
    Buffer.from("PK\x03\x04"),
    Buffer.alloc(8388608, 5),
  ]);
  await alice.getByLabel(/Build archive/).setInputFiles({
    name: "Kitchen.zip",
    mimeType: "application/zip",
    buffer: zip,
  });
  await alice.getByLabel("Build label").fill("Kitchen / Windows");
  await alice.route(
    "**/parts/*",
    (route) => route.fulfill({ status: 429, json: { error: "Busy" } }),
    { times: 1 },
  );
  await button(alice, "Upload and create link").click();
  const link = await alice.getByLabel(/Playtest link/).inputValue();
  if (process.env.SHED_SCREENSHOTS)
    await alice.screenshot({
      path: join(process.env.SHED_SCREENSHOTS, "team-build.png"),
    });
  const landing = await tab();
  await landing.goto(link);
  const download = await landing.getByRole("link").getAttribute("href");
  const bytes = await fetch(new URL(download, link));
  assert.equal(bytes.status, 200);
  assert.ok(Buffer.from(await bytes.arrayBuffer()).equals(zip));
  await button(alice, "Revoke link").click();
  await button(alice, "Revoke link").waitFor({ state: "detached" });
  assert.equal((await fetch(link)).status, 404);
  await landing.close();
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
        {
          name: "private-removed.bin",
          source: "private/removed.bin",
          url: "blob:missing",
          mark: { label: "private annotation" },
        },
        {
          name: "private-large.mp4",
          file: new File(
            [new Uint8Array(64 * 1024 * 1024 + 1)],
            "private-large.mp4",
          ),
          url: "",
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
  await alice.waitForFunction(() =>
    window.probe.events.some((e) => e.payload.id === "old"),
  );
  assert.deepEqual(
    await alice.evaluate(() =>
      window.probe.events
        .find((e) => e.payload.id === "old")
        .payload.files.slice(1),
    ),
    [{ unavailable: true }, { unavailable: true }],
  );
  assert.ok(
    await second.evaluate(() =>
      window.ws.p.messages
        .find((m) => m.id === "old")
        .text.includes("[Attachment unavailable]"),
    ),
  );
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
      window.ws.pendingMedia().some((d) => d.failed),
  );
  assert.equal(
    await second.evaluate(() => window.ws.p.messages.at(-1).events.length),
    1,
  );
  await second.route("**/events?*", (route) => route.abort(), { times: 1 });
  await first.evaluate(() =>
    window.ws.client.publish("heartbeat", {}, { branch: "lighting" }),
  );
  await second.waitForFunction(
    () =>
      window.ws.p.entries.find((e) => e.id === "missing")?.attachments
        .length === 1,
  );
  await first.evaluate(() => {
    const w = window.ws;
    for (const id of ["solo", "excluded"])
      w.p.entries.push({
        id,
        type: "doc",
        title: id,
        body: "Original",
        updated: Date.now(),
        attachments: [],
      });
    w.shareLocal(["solo"]);
  });
  await second.waitForFunction(() =>
    window.ws.p.entries.some((e) => e.id === "solo"),
  );
  assert.equal(
    await second.evaluate(() =>
      window.ws.p.entries.some((e) => e.id === "excluded"),
    ),
    false,
  );
  await second.evaluate(() => {
    window.draft = { ...window.ws.p.entries.find((e) => e.id === "solo") };
  });
  await first.evaluate(() =>
    window.ws.edit({
      ...window.ws.p.entries.find((e) => e.id === "solo"),
      body: "First",
    }),
  );
  await second.waitForFunction(() =>
    window.ws.p.entries.some((e) => e.body === "First"),
  );
  await second.evaluate(async () => {
    const w = window.ws;
    await w.client.publish(
      "entry",
      {
        ...window.draft,
        revision: crypto.randomUUID(),
        baseRevision: window.draft.revision,
        body: "Second",
        files: [],
      },
      { branch: "project" },
    );
    w.edit({ ...window.draft, body: "Stale editor" });
  });
  await first.waitForFunction(() =>
    window.ws.p.entries.some((e) => e.body === "Second"),
  );
  assert.equal(
    await first.evaluate(() =>
      window.ws.p.entries.some((e) => e.body === "Stale editor"),
    ),
    false,
  );
  assert.equal(
    await second.evaluate(() => {
      const w = window.ws;
      const draft = w
        .localEntries()
        .find((entry) => entry.body === "Stale editor");
      return draft?.localOnly && w.shareLocal([draft.id]);
    }),
    1,
  );
  for (const p of [first, second]) {
    await p.waitForFunction(
      () =>
        window.ws.p.entries.some((e) => e.body === "Second") &&
        window.ws.p.entries.some((e) => e.body === "Stale editor"),
    );
    assert.deepEqual(
      await p.evaluate(() =>
        window.ws.p.entries
          .filter((e) => e.title.startsWith("solo"))
          .map((e) => [e.title, e.body])
          .sort((a, b) => a[1].localeCompare(b[1])),
      ),
      [
        ["solo", "First"],
        ["solo (conflict copy)", "Second"],
        ["solo (conflict copy)", "Stale editor"],
      ],
    );
  }
  await first.route("**/files/*", async (route) => {
    if (route.request().method() === "PUT")
      await route.fulfill({
        status: 413,
        headers: { "Access-Control-Allow-Origin": base },
        body: "{}",
      });
    else await route.continue();
  });
  await first.evaluate(async () => {
    const client = window.ws.client;
    await client.upload(new Blob(["retry large asset"]));
    await client.upload(new Blob(["discard large asset"]));
    await client.publish(
      "entry",
      {
        type: "task",
        title: "Still working",
        id: "after-rejection",
        body: "",
        updated: Date.now(),
        files: [],
      },
      { branch: "project" },
    );
  });
  await second.waitForFunction(() =>
    window.ws.p.entries.some((e) => e.id === "after-rejection"),
  );
  const failures = await first.evaluate(() => window.ws.client.failed());
  assert.equal(failures.length, 2);
  assert.match(failures[0].reason, /413/);
  await first.unroute("**/files/*");
  await first.evaluate(async ([retry, discard]) => {
    await window.ws.client.resolveFailed(discard.seq, false);
    await window.ws.client.resolveFailed(retry.seq, true);
  }, failures);
  await drained(first);
  assert.equal(
    (await first.evaluate(() => window.ws.client.failed())).length,
    0,
  );
  let releaseEcho;
  const secondPost = new Promise((resolve) => {
    releaseEcho = resolve;
  });
  await first.route("**/events", async (route) => {
    if (
      route.request().method() === "POST" &&
      route.request().postDataJSON().payload.body === "Second edit"
    )
      await secondPost;
    await route.continue();
  });
  const firstRevision = await first.evaluate(() => {
    const w = window.ws;
    const record = {
      id: "echo",
      type: "task",
      title: "Echo",
      body: "First edit",
      attachments: [],
    };
    w.edit(record);
    const revision = record.revision;
    w.edit({ ...record, body: "Second edit" });
    return revision;
  });
  await first.waitForFunction(
    (rev) => window.ws.p.entryHeads["id:echo"] === rev,
    firstRevision,
  );
  assert.equal(
    await first.evaluate(
      () => window.ws.p.entries.find((e) => e.id === "echo").body,
    ),
    "Second edit",
  );
  releaseEcho();
  await first.waitForFunction(
    () => !window.ws.p.entries.find((e) => e.id === "echo").awaitingEcho,
  );
  await first.unroute("**/events");
  const sequence = await first.evaluate(() => {
    const w = window.ws;
    w.disconnect();
    w.edit({
      ...w.p.entries.find((e) => e.id === "echo"),
      body: "Solo changes",
    });
    return w.p.lastSeq;
  });
  await first.evaluate(
    (c) => window.ws.connect({ ...c, projectId: undefined }),
    aliceConfig,
  );
  await first.waitForFunction(() => window.ws.status === "Connected");
  assert.ok(await first.evaluate((n) => window.ws.p.lastSeq >= n, sequence));
  await first.evaluate(async (c) => {
    const w = window.ws;
    w.disconnect();
    w.p.lastSeq = 0;
    await w.connect(c);
  }, aliceConfig);
  await first.waitForFunction(
    (n) => window.ws.p.lastSeq >= n && window.ws.status === "Connected",
    sequence,
  );
  assert.deepEqual(
    await first.evaluate(() =>
      window.ws.p.entries
        .filter((e) => e.title.startsWith("Echo"))
        .map((e) => e.body),
    ),
    ["Solo changes"],
  );
  for (const id of ["retry-media", "skip-media"]) {
    await second.route(
      "**/files/" + media,
      async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, status: 404, body: "{}" });
      },
      { times: 1 },
    );
    await first.evaluate(
      ([id, hash]) =>
        window.ws.client.publish(
          "message",
          {
            id,
            title: "Download",
            text: "Look",
            role: "user",
            events: [],
            files: [{ hash, name: "clip.webm" }],
          },
          { branch: "lighting", thread: id },
        ),
      [id, media],
    );
    await second.waitForFunction(
      (id) => window.ws.pendingMedia().some((d) => d.id === id && d.retry),
      id,
    );
    await second.evaluate((id) => {
      const row = window.ws.pendingMedia().find((d) => d.id === id);
      if (id === "retry-media") row.retry();
      else row.skip();
    }, id);
    await second.waitForFunction((id) => !window.ws.waitingForMedia(id), id);
    assert.equal(
      await second.evaluate(
        (id) =>
          window.ws.p.messages.find((m) => m.id === id).attachments.length,
        id,
      ),
      id === "retry-media" ? 1 : 0,
    );
  }
  await first.route("**/files/*", async (route) => {
    if (route.request().method() === "PUT")
      await route.fulfill({
        status: 413,
        headers: { "Access-Control-Allow-Origin": base },
        body: "{}",
      });
    else await route.continue();
  });
  const rejectedMessage = await first.evaluate(() => {
    const w = window.ws;
    const chat = w.p.chats.find((c) => c.id === "scene-1");
    const file = new File(["recoverable after discard"], "queued.txt");
    w.comment(chat, "answer", "Retry after discard", [
      { name: file.name, file, url: URL.createObjectURL(file) },
    ]);
    return w.p.messages.at(-1).id;
  });
  await first.evaluate(() => window.ws.pending);
  await drained(first);
  assert.equal(
    (await first.evaluate(() => window.ws.client.failed())).length,
    2,
  );
  assert.equal(
    await first.evaluate(
      (id) => window.ws.p.messages.find((m) => m.id === id).sharedId,
      rejectedMessage,
    ),
    undefined,
  );
  await first.unroute("**/files/*");
  await first.evaluate(async () => {
    const w = window.ws;
    for (const item of await w.client.failed())
      await w.client.resolveFailed(item.seq, false);
    w.edit({
      id: "resend",
      type: "handoff",
      title: "Retry handoff",
      body: "a".repeat(40),
      branch: "lighting",
      thread: "scene-1",
      attachments: [],
    });
  });
  await first.waitForFunction(
    (id) => window.ws.p.messages.some((m) => m.id === id && m.sharedId === id),
    rejectedMessage,
  );
  await second.waitForFunction(
    (id) =>
      window.ws.p.messages.some(
        (m) => m.id === id && m.attachments.length === 1,
      ),
    rejectedMessage,
  );
  assert.equal(
    await second.evaluate(
      (id) => window.ws.p.messages.filter((m) => m.id === id).length,
      rejectedMessage,
    ),
    1,
  );
  let releaseTask;
  const taskGate = new Promise((resolve) => {
    releaseTask = resolve;
  });
  await second.route(
    "**/files/" + media,
    async (route) => {
      await taskGate;
      await route.continue();
    },
    { times: 1 },
  );
  const sendTask = (id) =>
    first.evaluate(
      ([id, hash]) =>
        window.ws.client.publish(
          "entry",
          {
            id,
            type: "task",
            title: "Review",
            body: "",
            stage: "To do",
            files: [
              { hash, name: "clip.webm", mark: { label: "Frame", time: 5 } },
            ],
            updated: Date.now(),
            revision: crypto.randomUUID(),
          },
          { branch: "project" },
        ),
      [id, media],
    );
  await sendTask("moving");
  await second.waitForFunction(() =>
    window.ws.pendingMedia().some((d) => d.id === "moving"),
  );
  await second.evaluate(() => {
    const w = window.ws;
    const doc = w.p.entries.find((e) => e.id === "moving");
    const file = new File(["design notes"], "notes.txt");
    w.edit({
      ...doc,
      stage: "Review",
      attachments: [{ name: file.name, file, url: URL.createObjectURL(file) }],
    });
    window.taskDraft = w.entryDraft(doc);
  });
  await first.waitForFunction(() =>
    window.ws.p.entries.some(
      (e) =>
        e.id === "moving" && e.stage === "Review" && e.attachments.length === 2,
    ),
  );
  releaseTask();
  await second.waitForFunction(
    () =>
      window.ws.p.entries.find((e) => e.id === "moving").attachments.length ===
      2,
  );
  await second.evaluate(() =>
    window.ws.edit({ ...window.taskDraft, body: "Saved after download" }),
  );
  await first.waitForFunction(() =>
    window.ws.p.entries.some(
      (e) =>
        e.id === "moving" &&
        e.body === "Saved after download" &&
        e.attachments.length === 2,
    ),
  );
  assert.deepEqual(
    await first.evaluate(() =>
      window.ws.p.entries
        .find((e) => e.id === "moving")
        .attachments.map((a) => [a.name, a.mark?.time || 0]),
    ),
    [
      ["clip.webm", 5],
      ["notes.txt", 0],
    ],
  );
  await second.evaluate(() => {
    const w = window.ws;
    const row = w.p.entries.find((e) => e.id === "moving");
    w.edit(
      { ...row, body: "Intentional removal" },
      new Set([row.attachments[0]]),
    );
  });
  await first.waitForFunction(() =>
    window.ws.p.entries.some(
      (e) =>
        e.id === "moving" &&
        e.body === "Intentional removal" &&
        e.attachments.length === 1 &&
        e.attachments[0].name === "notes.txt",
    ),
  );
  await second.route(
    "**/files/" + media,
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, status: 404, body: "{}" });
    },
    { times: 1 },
  );
  await sendTask("failed-task");
  await second.waitForFunction(() =>
    window.ws.pendingMedia().some((d) => d.id === "failed-task" && d.failed),
  );
  for (const stage of ["Review", "Done"]) {
    await second.evaluate((stage) => {
      const w = window.ws;
      if (stage === "Done")
        w.pendingMedia()
          .find((d) => d.id === "failed-task")
          .skip();
      w.edit({ ...w.p.entries.find((e) => e.id === "failed-task"), stage });
    }, stage);
    await first.waitForFunction(
      (stage) =>
        window.ws.p.entries.some(
          (e) =>
            e.id === "failed-task" &&
            e.stage === stage &&
            e.attachments[0]?.mark?.time === 5,
        ),
      stage,
    );
  }
  await second.evaluate(async () => {
    window.ws.client.stop();
    await window.ws.flush();
  });
  await second.reload();
  await second.waitForFunction(() => !!window.probe?.workspace);
  await second.evaluate((c) => window.probe.workspace(c), bobConfig);
  await second.waitForFunction(() => window.ws.status === "Connected");
  assert.equal(
    await second.evaluate(() => {
      const w = window.ws;
      const row = w.p.entries.find((e) => e.id === "failed-task");
      w.edit({ ...row, body: "Edited after restart" });
      return w.missingCount(row);
    }),
    1,
  );
  await first.waitForFunction(() =>
    window.ws.p.entries.some(
      (e) =>
        e.id === "failed-task" &&
        e.body === "Edited after restart" &&
        e.attachments[0]?.mark?.time === 5,
    ),
  );
  const cancelCount = await second.evaluate(async () => {
    const w = window.ws;
    let count = 0,
      finish;
    const complete = new Promise((resolve) => {
      finish = resolve;
    });
    window.__TAURI_INTERNALS__ = {
      invoke: async () => {
        const cancelled = ++count === 22;
        if (cancelled) finish();
        return { cancelled };
      },
    };
    w.jobs.set("cancel-test", {
      preparation: new AbortController(),
      started: true,
      message: { id: "waiting-for-registration" },
      complete,
    });
    try {
      await Promise.race([
        w.stop("cancel-test"),
        new Promise((_, reject) =>
          setTimeout(() => reject(Error("Timed out stopping agent")), 5000),
        ),
      ]);
      return count;
    } finally {
      w.jobs.delete("cancel-test");
      delete window.__TAURI_INTERNALS__;
    }
  });
  assert.equal(cancelCount, 22);
  await first.evaluate(async () => {
    const w = window.ws;
    const running = {
      id: "crashed-run",
      role: "assistant",
      author: "Codex",
      thread: "scene-1",
      branch: "lighting",
      state: "working",
      text: "Shared progress",
      events: [],
      attachments: [],
      at: Date.now(),
    };
    w.p.messages.push(running, {
      ...running,
      id: "unshared-run",
      text: "Local only",
    });
    w.publish(running);
    await w.pending;
  });
  await first.waitForFunction(
    () => window.ws.p.messages.find((m) => m.id === "crashed-run")?.live?.local,
  );
  await second.waitForFunction(
    () =>
      window.ws.p.messages.find((m) => m.id === "crashed-run")?.state ===
      "working",
  );
  await second.evaluate(async () => {
    const w = window.ws;
    w.client.stop();
    await w.flush();
  });
  await second.reload();
  await second.waitForFunction(() => !!window.probe?.workspace);
  await second.evaluate((c) => window.probe.workspace(c), bobConfig);
  await second.waitForFunction(() => window.ws.status === "Connected");
  assert.equal(
    await second.evaluate(
      () => window.ws.p.messages.find((m) => m.id === "crashed-run").state,
    ),
    "working",
  );
  const before = await first.evaluate(() => window.ws.p.lastSeq);
  await second.evaluate(() =>
    window.ws.client.publish(
      "message-interrupted",
      { id: "crashed-run" },
      { branch: "lighting", thread: "scene-1" },
    ),
  );
  await first.waitForFunction((seq) => window.ws.p.lastSeq > seq, before);
  assert.equal(
    await first.evaluate(
      () => window.ws.p.messages.find((m) => m.id === "crashed-run").state,
    ),
    "working",
  );
  await first.evaluate(async () => {
    const w = window.ws;
    w.client.stop();
    const m = w.p.messages.find((m) => m.id === "crashed-run");
    m.text += " unsent-local-text";
    m.events.push({ id: m.id, type: "tool", text: "unsent-local-tool" });
    m.checkpoint = "unsent-local-checkpoint";
    m.attachments.push({
      name: "unsent-local-file",
      file: new File(["private"], "unsent-local-file"),
      url: "",
    });
    await w.flush();
  });
  await first.reload();
  await first.waitForFunction(() => !!window.probe?.workspace);
  await first.evaluate((c) => window.probe.workspace(c), aliceConfig);
  await second.waitForFunction(
    () =>
      window.ws.p.messages.find((m) => m.id === "crashed-run")?.state ===
      "interrupted",
  );
  await first.waitForFunction(
    () => !window.ws.p.messages.find((m) => m.id === "crashed-run").live,
  );
  assert.deepEqual(
    await second.evaluate(() => {
      const m = window.ws.p.messages.find((m) => m.id === "crashed-run");
      return [
        m.text,
        m.events.length,
        m.attachments.length,
        window.ws.p.messages.some((m) => m.id === "unshared-run"),
      ];
    }),
    ["Shared progress", 0, 0, false],
  );
  await alice.waitForFunction(
    (id) =>
      window.probe.events.some(
        (e) => e.deviceId === id && e.kind === "message-interrupted",
      ),
    aliceConfig.deviceId,
  );
  const observed = await alice.evaluate(() => window.probe.events);
  assert.deepEqual(
    observed
      .filter(
        (e) =>
          e.kind === "message-interrupted" &&
          e.deviceId === aliceConfig.deviceId,
      )
      .map((e) => e.payload),
    [{ id: "crashed-run" }],
  );
  assert.doesNotMatch(JSON.stringify(observed), /unshared-run|unsent-local-/);
  const updatedHeaders = {
    "access-control-allow-origin": base,
    "access-control-expose-headers":
      "X-Shed-Version, X-Shed-Protocol, X-Shed-Min-Protocol",
    "x-shed-min-protocol": "2",
    "x-shed-protocol": "2",
    "x-shed-version": "2.0.0",
  };
  await bob.route("**/v1/version", (route) =>
    route.fulfill({
      status: 200,
      headers: updatedHeaders,
      json: { release: "2.0.0", minimum: 2, protocol: 2 },
    }),
  );
  await bob.route(
    "**/events",
    (route) =>
      route.fulfill({
        status: 426,
        headers: updatedHeaders,
        json: { error: "Update client" },
      }),
    { times: 1 },
  );
  await bob.evaluate(() =>
    window.probe.client.publish("heartbeat", {}, { branch: "pause-test" }),
  );
  await bob.getByText(/Protocol mismatch/).waitFor();
  assert.equal(await bob.evaluate(() => window.probe.client.pending()), 1);
  assert.equal(
    await bob.evaluate(async () => (await window.probe.client.failed()).length),
    0,
  );
  await bob.unroute("**/v1/version");
  await alice.evaluate(() =>
    window.probe.client.publish("heartbeat", {}, { branch: "wake" }),
  );
  await drained(bob);
  await alice.waitForFunction(() =>
    window.probe.events.some((e) => e.branch === "pause-test"),
  );
  await button(alice, "Revoke").click();
  await button(alice, "Confirm revoke").click();
  await bob.getByText("Invalid or revoked key.", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Passed browser sync: protocol mismatch and recovery, invitation, consent, presence privacy, offline media, storage migration and secret handling, replay, deduplication, handoff, attachment recovery, workspace resume, comments, selective sharing, conflict copies, quarantine, malformed updates and revocation.",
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
