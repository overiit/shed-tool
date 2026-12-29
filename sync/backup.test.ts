import { afterEach, beforeEach, test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  readdirSync,
  readFileSync,
  existsSync,
  linkSync,
} from "node:fs";
import { startSync } from "./server";
import { maintenance } from "./backup";
import { digest, localS3 } from "./local-s3";
import type { StorageConfig } from "./storage-api";
import { bucketSecrets } from "./storage-secrets";
import { request } from "./client";

let dir: string,
  live: string,
  snapshot: string,
  restored: string,
  server: ReturnType<typeof startSync> | undefined;
const key = crypto.randomUUID();
const bytes = new TextEncoder().encode("Kitchen footage");
const id = digest(bytes);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "shed-backup-"));
  live = join(dir, "live");
  snapshot = join(dir, "snapshot");
  restored = join(dir, "new server");
  server = startSync({ SHED_DATA: live, SHED_OWNER_KEY: key, SHED_PORT: "0" });
});
async function stop() {
  await server?.close();
  server = undefined;
}
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});
function cli(mode: string, root: string, ...args: string[]) {
  const command = process.env.SHED_SYNC_EXE;
  const result = spawnSync(
    command || process.execPath,
    [...(command ? [] : [resolve("sync/server.ts")]), mode, snapshot, ...args],
    {
      env: { ...process.env, SHED_DATA: root, SHED_OWNER_KEY: key },
      encoding: "utf8",
      timeout: 10000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.stdout + result.stderr).not.toContain(key);
  return { code: result.status, text: result.stdout + result.stderr };
}
function call(path: string, token = key, body?: object) {
  return request(
    server!.server.url.origin + "/v1/" + path,
    body instanceof Uint8Array
      ? { method: "PUT", body: new Uint8Array(body) }
      : body
        ? { method: "POST", body: JSON.stringify(body) }
        : {},
    token,
  );
}
test("a second client recovers project history and media from an offline snapshot", async () => {
  const primary = server!.project.id;
  const member = await (await call("keys", key, { label: "Reviewer" })).json();
  const project = await (
    await call("projects", key, { name: "Kitchen" })
  ).json();
  const prefix = "projects/" + project.id + "/";
  await call(prefix + "files/" + id, key, bytes);
  await call(prefix + "events", member.key, {
    branch: "main",
    deviceId: "device-id",
    nickname: "Robin",
    id: "message",
    kind: "chat",
    payload: { text: "Test build" },
  });
  expect(() => startSync({ SHED_DATA: live, SHED_PORT: "0" })).toThrow("busy");
  expect(cli("backup", live).code).toBe(1);
  expect(existsSync(snapshot)).toBe(false);
  await stop();
  const wal = new Database(join(live, "shed.sqlite"));
  try {
    wal.exec(
      "PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;UPDATE project SET name='Latest' WHERE name='Kitchen'",
    );
    const saved = cli("backup", live);
    expect(saved.code, saved.text).toBe(0);
  } finally {
    wal.close();
  }
  expect(cli("verify-backup", live).code).toBe(0);
  const check = cli("restore", restored, "--dry-run");
  expect(check.code, check.text).toBe(0);
  expect(check.text).toContain("Latest - 1 event, 1 attachment");
  expect(check.text).toContain("Restore folder: " + restored);
  expect(existsSync(restored)).toBe(false);
  for (const flags of [
    ["--dryrun"],
    ["--dry-run", "--objects"],
    ["--check-remote"],
    ["--dry-run", "--objects", "--check-remote"],
    ["--dry-run", "--version"],
  ]) {
    expect(cli("restore", restored, ...flags).code).toBe(1);
    expect(existsSync(restored)).toBe(false);
  }
  expect(cli("restore", live, "--dry-run").code).toBe(1);
  expect(cli("restore", join(snapshot, "nested"), "--dry-run").code).toBe(1);
  mkdirSync(restored);
  expect(cli("restore", restored, "--dry-run").code).toBe(0);
  expect(readdirSync(restored)).toHaveLength(0);
  const interrupted = join(dir, "interrupted");
  mkdirSync(interrupted);
  writeFileSync(join(interrupted, ".shed-lease.sqlite"), "");
  expect(cli("restore", interrupted, "--dry-run").code).toBe(1);
  expect(cli("restore", interrupted).code).toBe(1);
  expect(readdirSync(interrupted)).toEqual([".shed-lease.sqlite"]);
  expect(cli("backup", live).code).toBe(1);
  expect(cli("restore", live).code).toBe(1);
  const result = cli("restore", restored);
  expect(result.code, result.text).toBe(0);
  server = startSync({ SHED_DATA: restored, SHED_PORT: "0" });
  expect(server.project.id).toBe(primary);
  expect((await (await call("projects", member.key)).json())[1]).toMatchObject({
    name: "Latest",
    id: project.id,
  });
  expect(
    (await (await call(prefix + "events", member.key)).json()).events[0],
  ).toMatchObject({ payload: { text: "Test build" }, keyId: member.id });
  expect(await (await call(prefix + "files/" + id, member.key)).text()).toBe(
    "Kitchen footage",
  );
  await expect(
    call("projects/" + primary + "/files/" + id, member.key),
  ).rejects.toThrow();
  expect((await call("session")).status).toBe(200);
}, 20000);
test("missing chat-only project databases need explicit confirmation", async () => {
  const { id } = await (await call("projects", key, { name: "Ideas" })).json();
  await stop();
  expect(() => maintenance("backup", snapshot, live)).toThrow("Ideas");
  expect(maintenance("backup", snapshot + "-next", live, [id]).unopened).toBe(
    1,
  );
});
test("rejects partial, damaged and linked backup files without touching existing data", async () => {
  await call("projects/" + server!.project.id + "/files/" + id, key, bytes);
  await stop();
  expect(() => maintenance("backup", join(live, "snapshot"), live)).toThrow(
    "outside",
  );
  maintenance("backup", snapshot, live);
  expect(() => startSync({ SHED_DATA: snapshot, SHED_PORT: "0" })).toThrow(
    "backup",
  );
  const blob = join(snapshot, "files", id);
  expect(() =>
    maintenance("restore", snapshot, join(snapshot, "nested")),
  ).toThrow("outside");
  expect(existsSync(join(snapshot, "nested"))).toBe(false);
  writeFileSync(blob, Buffer.alloc(bytes.length));
  expect(() => maintenance("restore", snapshot, restored)).toThrow("checksum");
  expect(existsSync(restored)).toBe(false);
  rmSync(blob);
  linkSync(join(live, "files", id), blob);
  expect(() => maintenance("verify-backup", snapshot, live)).toThrow("links");
  rmSync(blob);
  writeFileSync(blob, bytes);
  mkdirSync(restored);
  writeFileSync(join(restored, "keep"), "existing");
  expect(() => maintenance("restore", snapshot, restored)).toThrow("empty");
  expect(readdirSync(restored)).toEqual(["keep"]);
  writeFileSync(join(restored, ".shed-incomplete"), "restore");
  expect(() => startSync({ SHED_DATA: restored, SHED_PORT: "0" })).toThrow(
    "Incomplete",
  );
  const db = new Database(join(snapshot, "shed.sqlite"));
  db.exec("UPDATE project SET name='Changed'");
  db.close();
  expect(() => maintenance("restore", snapshot, restored)).toThrow("checksum");
});
test("sealed bucket credentials remain private and the CLI flags offsite dependencies", async () => {
  const project = server!.project.id;
  await stop();
  const remote = {
    bucket: "test-bucket",
    endpoint: "https://test.invalid",
    region: "auto",
    accessKeyId: "private-id",
  };
  const token = crypto.randomUUID();
  const sealed = bucketSecrets(live, project).seal(remote, token);
  const db = new Database(join(live, "shed.sqlite"));
  db.query("UPDATE storage SET settings=?").run(
    JSON.stringify({
      active: "remote",
      sealed,
      remote,
      migration: { state: "idle" },
    }),
  );
  db.query("INSERT INTO files VALUES(?,?)").run(id, bytes.length);
  db.close();
  writeFileSync(join(live, "owner.key"), key);
  writeFileSync(join(live, "files", id), "stale");
  const saved = cli("backup", live);
  expect(saved.code, saved.text).toBe(0);
  expect(saved.text).toContain("S3/R2");
  expect(saved.text).not.toContain(token);
  expect(saved.text).not.toContain(remote.accessKeyId);
  const offline = cli("verify-backup", restored);
  expect(offline.code).toBe(0);
  expect(offline.text).toContain("Bucket not checked");
  expect(cli("restore", restored, "--dry-run").code).toBe(1);
  const copy = join(dir, "bucket");
  const objects = join(copy, "shed", project);
  mkdirSync(objects, { recursive: true });
  const dry = () => cli("restore", restored, "--dry-run", "--objects", copy);
  expect(dry().code).toBe(1);
  const path = join(objects, id);
  writeFileSync(path, Buffer.alloc(bytes.length));
  expect(dry().code).toBe(1);
  writeFileSync(path, bytes);
  expect(dry().code).toBe(0);
  expect(cli("verify-backup", restored, "--objects", copy).code).toBe(0);
  expect(existsSync(restored)).toBe(false);
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect(readdirSync(objects)).toEqual([id]);
  linkSync(path, join(dir, "extra"));
  expect(dry().code).toBe(1);
  expect(existsSync(join(snapshot, "owner.key"))).toBe(false);
  expect(
    readFileSync(join(snapshot, "shed-backup.json"), "utf8"),
  ).not.toContain(sealed);
  expect(maintenance("restore", snapshot, restored)).toMatchObject({
    external: 1,
    local: 0,
  });
  expect(bucketSecrets(restored, project).open(remote, sealed)).toBe(token);
  rmSync(join(snapshot, "storage.key"));
  expect(() => maintenance("verify-backup", snapshot, live)).toThrow(
    "storage.key",
  );
}, 20000);

test("dry runs reject unexpected WAL headers before SQLite can create sidecars", async () => {
  await stop();
  maintenance("backup", snapshot, live);
  const file = join(snapshot, "shed.sqlite");
  const wal = readFileSync(file);
  wal[18] = wal[19] = 2;
  writeFileSync(file, wal);
  const before = readdirSync(snapshot);
  const check = cli("restore", restored, "--dry-run");
  expect(check.code).toBe(1);
  expect(check.text).toContain("write-ahead log");
  expect(readdirSync(snapshot)).toEqual(before);
  expect(readFileSync(file)).toEqual(wal);
  expect(existsSync(restored)).toBe(false);
});

test("recovery rejects events with lost project attachment references", async () => {
  const project = server!.project.id;
  await call("projects/" + project + "/files/" + id, key, bytes);
  await call("projects/" + project + "/events", key, {
    id: "one",
    kind: "message",
    branch: "main",
    nickname: "Robin",
    deviceId: "device",
    thread: "review",
    payload: {
      id: "msg",
      title: "Preview",
      text: "Look",
      role: "assistant",
      events: [],
      files: [{ hash: id, name: "clip.txt" }],
    },
  });
  await stop();
  const db = new Database(join(live, "shed.sqlite"));
  db.exec("DELETE FROM project_files");
  db.close();
  expect(() => maintenance("backup", snapshot, live)).toThrow(
    "absent from the file index",
  );
  expect(existsSync(join(snapshot, ".shed-incomplete"))).toBe(true);
  expect(cli("restore", restored, "--dry-run").code).toBe(1);
  expect(cli("restore", restored).code).toBe(1);
  expect(existsSync(restored)).toBe(false);
});

async function remoteSnapshot(config: StorageConfig) {
  const project = server!.project.id;
  await call("projects/" + project + "/files/" + id, key, bytes);
  await stop();
  const { secretAccessKey, ...remote } = config;
  const db = new Database(join(live, "shed.sqlite"));
  const sealed = bucketSecrets(live, project).seal(remote, secretAccessKey);
  db.query("UPDATE storage SET settings=?").run(
    JSON.stringify({
      active: "remote",
      sealed,
      remote,
      migration: { state: "idle" },
    }),
  );
  db.close();
  expect(maintenance("backup", snapshot, live)).toMatchObject({
    remote: true,
    local: 1,
    external: 0,
  });
}
async function checkRemote(config: StorageConfig, ...flags: string[]) {
  const command = process.env.SHED_SYNC_EXE;
  const verify = flags[0] === "verify-backup";
  const proc = Bun.spawn(
    [
      ...(command ? [command] : [process.execPath, resolve("sync/server.ts")]),
      ...(verify
        ? ["verify-backup", snapshot, ...flags.slice(1)]
        : ["restore", snapshot, "--dry-run", ...flags]),
    ],
    {
      env: {
        ...process.env,
        SHED_DATA: restored,
        SHED_ALLOW_LOCAL_S3: "1",
        SHED_ENDPOINT: config.endpoint,
        SHED_BUCKET: config.bucket,
        SHED_REGION: config.region,
        SHED_ACCESS_KEY_ID: config.accessKeyId,
        SHED_SECRET_ACCESS_KEY: config.secretAccessKey,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10000,
    },
  );
  const [code, out, err] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const text = out + err;
  for (const item of [config.secretAccessKey, config.accessKeyId, key])
    if (item.trim()) expect(text).not.toContain(item);
  expect(existsSync(restored)).toBe(false);
  return { code, text };
}

test("explicit check authenticates to local S3 and also verifies objects with local copies", async () => {
  const project = server!.project.id;
  const local = localS3(join(dir, "bucket"), project);
  try {
    await remoteSnapshot(local.config);
    const path = join(dir, "bucket", "files", id);
    const run = () => checkRemote(local.config, "--check-remote");
    expect((await run()).text).toContain("404");
    writeFileSync(path, bytes);
    const result = await run();
    expect(result.code, result.text).toBe(0);
    expect(result.text).toContain("objects verified: 1");
    expect(
      (
        await checkRemote(
          { ...local.config, secretAccessKey: "invalid-read-key" },
          "--check-remote",
        )
      ).text,
    ).toContain("403");
    writeFileSync(path, Buffer.alloc(bytes.length));
    expect((await run()).text).toContain("checksum");
    writeFileSync(path, Buffer.alloc(bytes.length + 1));
    expect((await run()).text).toContain("size");
    expect(readdirSync(join(dir, "bucket", "files"))).toEqual([id]);
  } finally {
    await local.stop();
  }
}, 20000);

test("read-only bucket checks pin the destination, never follow redirects and never use stored credentials", async () => {
  const calls: string[] = [];
  const project = server!.project.id;
  const bucket = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      calls.push(
        req.method +
          " " +
          path +
          " " +
          (req.headers
            .get("authorization")
            ?.includes("Credential=fixture-reader/")
            ? "reader"
            : "other"),
      );
      return path === "/redirect"
        ? new Response(bytes)
        : new Response(null, {
            status: 307,
            headers: { Location: "/redirect" },
          });
    },
  });
  try {
    const config = {
      region: "auto",
      endpoint: bucket.url.origin,
      bucket: "test-bucket",
      accessKeyId: "fixture-reader",
      secretAccessKey: crypto.randomUUID(),
    };
    await remoteSnapshot({
      ...config,
      accessKeyId: "stored",
      secretAccessKey: crypto.randomUUID(),
    });
    expect((await checkRemote(config)).code).toBe(1);
    expect(
      (await checkRemote({ ...config, bucket: "different" }, "--check-remote"))
        .text,
    ).toContain("No requests sent");
    expect(
      (
        await checkRemote(
          { ...config, endpoint: "http://127.0.0.1:1" },
          "--check-remote",
        )
      ).text,
    ).toContain("No requests sent");
    expect(
      (await checkRemote({ ...config, secretAccessKey: " " }, "--check-remote"))
        .code,
    ).toBe(1);
    expect(calls).toHaveLength(0);
    expect((await checkRemote(config, "--check-remote")).code).toBe(1);
    expect(calls).toEqual([
      "GET /test-bucket/shed/" + project + "/" + id + " reader",
    ]);
  } finally {
    await bucket.stop(true);
  }
}, 20000);

test("environment-only buckets support empty objects, retry a transient GET and preserve encoded bytes", async () => {
  await stop();
  live = join(dir, "fresh");
  const encoded = Bun.gzipSync(bytes);
  const empty = new Uint8Array();
  const objects = [empty, encoded];
  const calls: string[] = [];
  const remote = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      calls.push(req.method);
      if (calls.length === 1) return new Response(null, { status: 503 });
      if (req.url.endsWith(digest(empty)))
        return new Response(null, { status: 200 });
      if (req.url.endsWith(digest(encoded)))
        return new Response(encoded, {
          headers: { "Content-Encoding": "gzip" },
        });
      return new Response(null, { status: 404 });
    },
  });
  try {
    const config = {
      accessKeyId: "private-id",
      secretAccessKey: crypto.randomUUID(),
      endpoint: remote.url.origin,
      bucket: "backup",
      region: "auto",
    };
    server = startSync({
      SHED_DATA: live,
      SHED_OWNER_KEY: key,
      SHED_PORT: "0",
      SHED_ENDPOINT: config.endpoint,
      SHED_BUCKET: config.bucket,
      SHED_ACCESS_KEY_ID: config.accessKeyId,
      SHED_SECRET_ACCESS_KEY: config.secretAccessKey,
    });
    await stop();
    const db = new Database(join(live, "shed.sqlite"));
    for (const obj of objects)
      db.query("INSERT INTO files VALUES(?,?)").run(digest(obj), obj.length);
    db.close();
    expect(maintenance("backup", snapshot, live)).toMatchObject({
      remote: true,
      external: 2,
      local: 0,
    });
    expect(existsSync(join(snapshot, "storage.key"))).toBe(false);
    const before = digest(readFileSync(join(snapshot, "shed.sqlite")));
    const checked = await checkRemote(
      config,
      "verify-backup",
      "--check-remote",
    );
    expect(checked.code, checked.text).toBe(0);
    expect(calls).toEqual(["GET", "GET", "GET"]);
    expect(digest(readFileSync(join(snapshot, "shed.sqlite")))).toBe(before);
  } finally {
    await remote.stop(true);
  }
}, 20000);

test("projects sharing an object retain separate histories and one stored file", async () => {
  const primary = server!.project.id;
  const second = await (await call("projects", key, { name: "Props" })).json();
  for (const scope of [primary, second.id]) {
    await call("projects/" + scope + "/files/" + id, key, bytes);
    await call("projects/" + scope + "/events", key, {
      id: "note",
      kind: "entry",
      deviceId: "device",
      branch: "main",
      nickname: "Robin",
      payload: {
        id: "doc",
        title: "Kitchen",
        type: "doc",
        body: "Notes",
        updated: 1,
        files: [{ hash: id, name: "clip.txt" }],
      },
    });
  }
  await stop();
  expect(maintenance("backup", snapshot, live)).toMatchObject({
    projects: 2,
    local: 1,
  });
  const result = cli("restore", restored, "--dry-run");
  expect(result.code, result.text).toBe(0);
  expect(result.text.match(/1 event, 1 attachment/g)).toHaveLength(2);
  expect(existsSync(restored)).toBe(false);
  const db = new Database(join(live, second.id + ".sqlite"));
  try {
    db.query("UPDATE events SET raw=?").run(
      JSON.stringify({
        id: "note",
        kind: "entry",
        payload: { files: "broken" },
      }),
    );
    expect(() => maintenance("backup", snapshot + "-bad", live)).toThrow(
      "Invalid attachment list",
    );
    db.query("UPDATE events SET raw=?").run(
      JSON.stringify({ id: "other", kind: "chat", payload: { text: "test" } }),
    );
    expect(() => maintenance("backup", snapshot + "-mismatch", live)).toThrow(
      "Unreadable event",
    );
    db.query("UPDATE events SET raw=?").run(
      JSON.stringify({
        id: "note",
        kind: "proposal",
        payload: { text: "legacy" },
      }),
    );
    expect(maintenance("backup", snapshot + "-legacy", live).projects).toBe(2);
  } finally {
    db.close();
  }
}, 20000);
