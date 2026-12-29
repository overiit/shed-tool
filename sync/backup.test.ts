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
import { digest } from "./local-s3";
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
function cli(mode: string, root: string) {
  const command = process.env.SHED_SYNC_EXE;
  const result = spawnSync(
    command || process.execPath,
    [...(command ? [] : [resolve("sync/server.ts")]), mode, snapshot],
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
}, 10000);
