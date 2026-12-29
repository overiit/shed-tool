import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";

mkdirSync(".context/screens", { recursive: true });
await browserFixture("overlap", async (a, open, origin) =>
  withServer(origin, async ({ url, key }, { start, stop }) => {
    const headers = { authorization: "Bearer " + key };
    const create = async (path, body) => {
      const result = await fetch(new URL("v1/" + path, url), {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      assert(result.ok);
      return result.json();
    };
    const studio = await create("projects", { name: "Studio" });
    const other = await create("projects", { name: "Personal" });
    const b = await open();
    const member = await create("keys", { label: "Designer" });
    const profile = {
      url: new URL(studio.path, url).href,
      projectId: studio.id,
      deviceId: randomUUID(),
      nickname: "Alex",
      key,
    };
    const task = randomUUID(),
      shared = randomUUID();
    const connect = (page, config) =>
      page.evaluate((c) => window.connectTeam(c), config);
    await connect(a, profile);
    await connect(b, {
      ...profile,
      deviceId: randomUUID(),
      key: member.key,
      nickname: "Cleo",
    });
    for (const id of [task, shared])
      await a.evaluate((row) => window.editTask(row), {
        id,
        revision: randomUUID(),
        title: id === task ? "Menu animation" : "Restaurant lighting",
      });
    const settled = async (page, count) => {
      await page.waitForFunction(
        (n) =>
          window.ready() &&
          window.entries().length === n &&
          window.entries().every((row) => !row.awaitingEcho && !row.incoming),
        count,
        { timeout: 25000 },
      );
      const end = Date.now() + 10000;
      while (await page.evaluate(() => window.pending())) {
        assert(Date.now() < end, "Outbox did not drain");
        await page.waitForTimeout(100);
      }
    };
    await Promise.all([settled(a, 2), settled(b, 2)]);
    const status = a.locator(".syncButton");
    const offline = () => status.filter({ hasText: "Offline" }).waitFor();
    await stop();
    await offline();
    await a.evaluate(
      async ([task, shared]) => {
        await window.addFile(task, "menu.bin", 17);
        await window.editLocal(task, { body: "Shorter transition" });
        await window.addFile(shared, "evening.bin", 17);
      },
      [task, shared],
    );
    await b.evaluate(async (id) => {
      await window.addFile(id, "morning.bin", 42);
      await window.pauseClient();
    }, shared);
    await a.evaluate(() => window.restart());
    await a.evaluate(
      (id) => window.editLocal(id, { body: "Final transition" }),
      task,
    );
    const queued = await a.evaluate(() => window.pending());
    console.log(
      "Offline queue size for four edits and one unique file:",
      queued,
    );
    assert.equal(queued, 5);
    for (const isolated of [
      { ...profile, deviceId: randomUUID() },
      { ...profile, key: member.key },
      { ...profile, url: new URL(other.path, url).href, projectId: other.id },
    ])
      assert.equal(await a.evaluate((c) => window.probeQueue(c), isolated), 0);
    await a.getByTitle("Sync status").click();
    await a.getByText("5 queued for upload").waitFor();
    await a.getByText("4 updates and 1 file", { exact: true }).waitFor();
    const snap = async (state) => {
      await a.mouse.move(600, 300);
      const pop = await a
        .getByRole("dialog", { name: "Sync status" })
        .boundingBox();
      await a.screenshot({
        path: ".context/screens/sync-restart-" + state + ".png",
        clip: {
          x: 0,
          y: Math.max(0, pop.y - 10),
          width: 370,
          height: pop.height + 130,
        },
      });
    };
    await snap("offline");
    const next = a.waitForRequest((r) => r.url().endsWith("/v1/version"));
    await a.getByRole("button", { name: "Retry now" }).click();
    await next;
    await offline();
    const uploadRequests = [];
    const posts = [];
    let lost;
    await a.route("**/files/*", async (route) => {
      const req = route.request();
      if (req.method() !== "PUT") return route.continue();
      uploadRequests.push(req.url());
      if (uploadRequests.length !== 1) return route.continue();
      const response = await route.fetch();
      assert(response.ok());
      await route.abort();
    });
    let closed;
    const committed = new Promise((resolve) => {
      closed = resolve;
    });
    await a.route("**/events", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      posts.push(req.postDataJSON().id);
      if (lost) return route.continue();
      const response = await route.fetch();
      assert(response.ok());
      lost = posts[0];
      await stop();
      await route.abort();
      closed();
    });
    await start();
    await a.evaluate(() => window.dispatchEvent(new Event("online")));
    await Promise.race([
      committed,
      new Promise((_, reject) =>
        setTimeout(() => reject(Error("No server write")), 25000).unref(),
      ),
    ]);
    await offline();
    assert.equal(await a.evaluate(() => window.pending()), 4);
    await a.evaluate(() => window.restart());
    await start();
    await settled(a, 2);
    assert.equal(uploadRequests.length, 2);
    assert.equal(posts.filter((v) => v === lost).length, 2);
    assert.equal(new Set(posts).size, 4);
    await a.getByText("No queued uploads").waitFor();
    await snap("connected");
    await b.evaluate(() => window.restart());
    await Promise.all([settled(a, 3), settled(b, 3)]);
    const c = await open();
    await connect(c, { ...profile, deviceId: randomUUID(), nickname: "Sam" });
    await settled(c, 3);
    const read = (page) =>
      page.evaluate(() =>
        Promise.all(
          window
            .entries()
            .slice()
            .sort((x, y) => x.title.localeCompare(y.title))
            .map(async (row) => ({
              name: row.title,
              body: row.body,
              files: await Promise.all(
                row.attachments.map(async (a) => [
                  a.name,
                  a.file.size,
                  new Uint8Array(await a.file.slice(0, 1).arrayBuffer())[0],
                ]),
              ),
            })),
        ),
      );
    const expected = [
      {
        name: "Menu animation",
        body: "Final transition",
        files: [["menu.bin", 1048576, 17]],
      },
      {
        name: "Restaurant lighting",
        body: "Check the restaurant at sunset.",
        files: [["evening.bin", 1048576, 17]],
      },
      {
        name: "Restaurant lighting (conflict copy)",
        body: "Check the restaurant at sunset.",
        files: [["morning.bin", 1048576, 42]],
      },
    ];
    for (const page of [a, b, c]) assert.deepEqual(await read(page), expected);
    await a.getByText("Review copies", { exact: true }).first().waitFor();
    await snap("review");
    const legacy = await open();
    await checkUpgrade(legacy, await open(undefined, legacy.context()));
    const feed = async (row) => {
      const base = new URL(row.path, url).href + "/v1/projects/" + row.id + "/";
      const r = await fetch(base + "events?after=0&wait=0", { headers });
      assert(r.ok);
      return (await r.json()).events;
    };
    const saved = await feed(studio);
    assert.equal(saved.length, 7);
    assert.equal(saved.filter((ev) => ev.id === lost).length, 1);
    assert.deepEqual(await feed(other), []);
    const hashes = [];
    for (const byte of [17, 42]) {
      const hash = createHash("sha256")
        .update(Buffer.alloc(1048576, byte))
        .digest("hex");
      const r = await fetch(
        new URL(
          other.path + "/v1/projects/" + other.id + "/files/" + hash,
          url,
        ),
        { headers },
      );
      assert.equal(r.status, 404);
      hashes.push(hash);
    }
    await recoverDownloads(
      a,
      await open(),
      { ...profile, deviceId: randomUUID() },
      hashes,
      origin,
    );
    console.log(
      "Recovered edits and attachments after process restarts and lost receipts",
    );
  }),
);

async function checkUpgrade(page, second) {
  const result = await page.evaluate(async () => {
    const file = {
      type: "file",
      id: "a".repeat(64),
      blob: new Blob(["retained"]),
    };
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("shed-sync-outbox", 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore("outbox", {
          keyPath: "seq",
          autoIncrement: true,
        });
        store.createIndex("scope", "scope");
        store.add({ ...file, scope: "kitchen" });
        store.add({ type: "event", scope: "kitchen", body: "{}" });
        store.add({
          ...file,
          scope: "failed:cafe",
          reason: "Fixture rejection",
        });
        store.add({ ...file, scope: "earlier" });
        store.add({
          ...file,
          scope: "failed:earlier",
          reason: "Later rejection",
        });
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
          window.closedLegacy = true;
        };
        resolve();
      };
    });
    const first = window.queueFor("kitchen"),
      other = window.queueFor("cafe");
    const old = await new Promise((resolve, reject) => {
      const request = indexedDB.open("shed-sync-outbox", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const blocked = await first.count().catch((error) => error.message);
    old.close();
    await Promise.all(
      Array.from({ length: 10 }, () =>
        Promise.all([first.enqueue(file), other.enqueue(file)]),
      ),
    );
    const original = await first.first();
    return [
      await first.summary(),
      await original.blob.text(),
      original.seq,
      await other.summary(),
      (await other.failed()).length,
      window.closedLegacy,
      blocked,
    ];
  });
  assert.deepEqual(result, [
    { pending: 2, files: 1 },
    "retained",
    1,
    { pending: 1, files: 1 },
    1,
    true,
    "Close older Shed windows and reconnect to update the upload queue.",
  ]);
  const first = await page.evaluate(async () => {
    const kitchen = window.queueFor("kitchen");
    const row = await kitchen.first();
    await window.queueFor("cafe").remove(row.seq);
    return kitchen.summary();
  });
  assert.deepEqual(first, { pending: 2, files: 1 });
  assert.deepEqual(
    await second.evaluate(async () => {
      const box = window.queueFor("earlier");
      const [rejected] = await box.failed();
      await box.resolve(rejected.seq, true);
      return [
        (await box.first()).seq,
        await box.count(),
        (await box.failed()).length,
      ];
    }),
    [4, 1, 0],
  );
  await second.evaluate(async () => {
    const cafe = window.queueFor("cafe");
    const [rejected] = await cafe.failed();
    await cafe.resolve(rejected.seq, true);
  });
  assert.deepEqual(
    await page.evaluate(() => window.queueFor("cafe").summary()),
    { pending: 1, files: 1 },
  );
  await page.evaluate(async () => {
    const cafe = window.queueFor("cafe");
    window.stale = await cafe.first();
    await cafe.remove(window.stale.seq);
  });
  assert.equal(await second.evaluate(() => window.queueFor("cafe").count()), 0);
  assert.equal(
    await page.evaluate(() =>
      window.queueFor("cafe").reject(window.stale, "Late failure"),
    ),
    false,
  );
  const enqueue = (page) =>
    page.evaluate(() =>
      window.queueFor("cafe").enqueue({
        type: "file",
        id: "a".repeat(64),
        blob: new Blob(["retained"]),
      }),
    );
  await Promise.all([enqueue(page), enqueue(second)]);
  assert.deepEqual(
    await page.evaluate(() => window.queueFor("cafe").summary()),
    { pending: 1, files: 1 },
  );
  const reject = (tab) =>
    tab.evaluate(async () => {
      const queue = window.queueFor("cafe");
      window.beforeRetry = await queue.first();
      return queue.reject(window.beforeRetry, "Second failure");
    });
  assert.equal(await reject(page), true);
  assert.equal(
    await second.evaluate(async () => {
      const queue = window.queueFor("cafe");
      const [row] = await queue.failed();
      return queue.reject({ seq: row.seq }, "Another failure");
    }),
    true,
  );
  assert.equal(
    await page.evaluate(
      async () => (await window.queueFor("cafe").failed()).length,
    ),
    1,
  );
  await second.evaluate(async () => {
    const queue = window.queueFor("cafe");
    const [row] = await queue.failed();
    await queue.resolve(row.seq, true);
  });
  assert.equal(
    await page.evaluate(() =>
      window
        .queueFor("cafe")
        .reject(window.beforeRetry, "Stale failure after retry"),
    ),
    false,
  );
  assert.equal(await second.evaluate(() => window.queueFor("cafe").count()), 1);
}

async function recoverDownloads(author, reader, profile, hashes, origin) {
  const task = randomUUID();
  await author.evaluate((row) => window.editTask(row), {
    id: task,
    revision: randomUUID(),
    files: hashes.map((hash, i) => ({ name: "angle-" + i + ".bin", hash })),
  });
  await author.waitForFunction(
    (id) => window.entries().some((row) => row.id === id),
    task,
  );
  let interrupted = false,
    resumed = false;
  const disconnect = Promise.withResolvers(),
    late = Promise.withResolvers(),
    retry = Promise.withResolvers();
  await reader.route("**/files/*", async (route) => {
    if (route.request().url().endsWith(hashes[0])) {
      if (!interrupted)
        return route.fulfill({
          status: 404,
          headers: { "access-control-allow-origin": origin },
          json: { error: "Temporarily missing" },
        });
      resumed = true;
      await retry.promise;
    } else if (!resumed) await late.promise;
    await route.continue();
  });
  let calls = 0;
  let interruptedCheck = false;
  await reader.route("**/v1/version", async (route) => {
    if (!interrupted || interruptedCheck) return route.continue();
    interruptedCheck = true;
    await reader.evaluate(() => window.dispatchEvent(new Event("online")));
    await route.fulfill({
      status: 503,
      headers: { "access-control-allow-origin": origin },
      body: "Restarting",
    });
  });
  await reader.route("**/events?*", async (route) => {
    if (++calls !== 2) return route.continue();
    await disconnect.promise;
    await route.fulfill({
      status: 502,
      headers: { "access-control-allow-origin": origin },
      body: "Gateway unavailable",
    });
  });
  try {
    await reader.evaluate((config) => window.connectTeam(config), profile);
    const status = reader.locator(".syncButton");
    await status.filter({ hasText: "Missing files" }).waitFor();
    await status.click();
    interrupted = true;
    disconnect.resolve();
    await reader.getByRole("button", { name: "Retry now" }).click();
    const end = Date.now() + 10000;
    while (!resumed) {
      assert(Date.now() < end, "Recovery did not retry the missing file");
      await reader.waitForTimeout(20);
    }
    late.resolve();
    assert(interruptedCheck);
    await reader.waitForFunction(
      (id) => window.entries().find((row) => row.id === id)?.attachments.length,
      task,
    );
    retry.resolve();
    await reader.waitForFunction(
      (id) => !window.entries().find((row) => row.id === id)?.incoming,
      task,
    );
    assert.deepEqual(
      await reader.evaluate(
        (id) =>
          window
            .entries()
            .find((row) => row.id === id)
            .attachments.map((a) => a.name),
        task,
      ),
      ["angle-0.bin", "angle-1.bin"],
    );
  } finally {
    disconnect.resolve();
    late.resolve();
    retry.resolve();
  }
}
