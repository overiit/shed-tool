import type { BuildCheck } from "./runner-check";
import { actionCheck } from "../src/RunnerCheck";
import { probeRunner } from "./runner-probe";
import { unzipSync, zipSync } from "fflate";
import { downloadBuild, readPart } from "./artifact";
import { archiveOutput, freshOutput } from "./runner-build";
import { BUILD_CHUNK, hash, request, uploadBuild } from "./client";
import { runGitProcess, runRunner, sameDirectory } from "./runner";
import { Database } from "bun:sqlite";
import { runnerAccounts } from "./runner-accounts";
import { VERSION, serverHeaders } from "./version";
import { afterEach, expect, test } from "bun:test";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  copyFileSync,
  statSync,
  linkSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, delimiter } from "node:path";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { startSync } from "./server";
import {
  runnerCall,
  submitRunner,
  outputPath,
  type Device,
} from "./runner-api";

let dir: string, host: ReturnType<typeof startSync>;
function setup() {
  dir = mkdtempSync(join(tmpdir(), "shed-runner-test-"));
  const key = crypto.randomUUID();
  host = startSync({
    SHED_DATA: join(dir, "server"),
    SHED_OWNER_KEY: key,
    SHED_PORT: "0",
  });
  return { key, url: host.server.url.origin };
}
afterEach(async () => {
  await host.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 8 });
});

test("runner login mappings stay local and fail closed for unmapped providers", () => {
  setup();
  const member = crypto.randomUUID();
  const profiles = runnerAccounts([
    member + ":codex=art",
    "owner:claude=studio",
  ]);
  const forged = {
    provider: "codex",
    accounts: { codex: "default", claude: "default" },
  };
  expect(profiles(member, forged).accounts).toEqual({ codex: "art" });
  expect(() => profiles(crypto.randomUUID(), forged)).toThrow(
    "No local account",
  );
  expect(() => profiles(member, { provider: "claude" })).toThrow(
    "No local account",
  );
  expect(() => profiles("owner", forged)).toThrow("No local account");
  expect(profiles("owner", { provider: "claude" }).accounts).toEqual({
    claude: "studio",
  });
  expect(runnerAccounts([])("owner", forged).accounts).toEqual({
    codex: "default",
    claude: "default",
  });
  expect(() => runnerAccounts(["owner:codex=../other"])).toThrow();
  expect(() =>
    runnerAccounts(["owner:codex=foo", "owner:codex=bar"]),
  ).toThrow();
});

test("legacy pairing survives the server upgrade but requires a compatible runner heartbeat", async () => {
  const owner = setup();
  const { code } = await runnerCall(owner, "pair", {});
  const { id, key } = await runnerCall({ ...owner, key: "" }, "redeem", {
    code,
    name: "Old laptop",
    platform: "win32",
    actions: ["Check"],
  });
  await runnerCall(owner, "approve", { id });
  await host.close();
  const db = new Database(join(dir, "server", "shed.sqlite"));
  try {
    db.exec("DROP TABLE runner_versions");
  } finally {
    db.close();
  }
  host = startSync({ SHED_DATA: join(dir, "server"), SHED_PORT: "0" });
  owner.url = host.server.url.origin;
  expect((await runnerCall(owner, ""))[0]).toMatchObject({
    id,
    approved: true,
    compatible: false,
    online: false,
  });
  const job = {
    id: crypto.randomUUID(),
    head: "0".repeat(40),
    tree: "0".repeat(40),
    patch: "",
    device: id,
    kind: "action",
    action: "Check",
  };
  await expect(runnerCall(owner, "submit", job)).rejects.toThrow(
    "Update this runner",
  );
  const runner = { url: owner.url, key };
  expect((await runnerCall(runner, "next", {})).approved).toBe(true);
  expect((await runnerCall(owner, ""))[0]).toMatchObject({
    id,
    approved: true,
    compatible: true,
    online: true,
  });
  await runnerCall(owner, "submit", job);
  expect((await runnerCall(runner, "next", {})).task).toEqual(job);
});

test("owner can expire a code and narrow device permissions but cannot exceed the runner limit", async () => {
  const owner = setup();
  const blank = { ...owner, key: "" };
  const pair = async () => (await runnerCall(owner, "pair", {})).code;
  const redeem = (code: string, limit: string) =>
    runnerCall(blank, "redeem", {
      code,
      name: "Workshop",
      platform: "linux",
      actions: ["Check"],
      limit,
    });
  const code = await pair();
  expect((await runnerCall(owner, "cancel-pair", { code })).removed).toBe(true);
  await expect(redeem(code, "both")).rejects.toThrow("expired");
  await expect(redeem(await pair(), "other")).rejects.toThrow("registration");
  const { id, key } = await redeem(await pair(), "actions");
  const device = { url: owner.url, key };
  await expect(
    runnerCall(owner, "approve", { id, scope: "both" }),
  ).rejects.toThrow("capability");
  await runnerCall(owner, "approve", { id });
  const listed = await runnerCall(owner, "");
  expect(listed[0]).toMatchObject({ limit: "actions", scope: "actions" });
  expect(JSON.stringify(listed).includes(key)).toBe(false);
  const action = {
    device: id,
    id: crypto.randomUUID(),
    head: "0".repeat(40),
    tree: "0".repeat(40),
    patch: "",
    kind: "action",
    action: "Check",
  };
  const agent = {
    ...action,
    kind: "agent",
    request: { provider: "codex", prompt: "check" },
  };
  await expect(runnerCall(owner, "submit", agent)).rejects.toThrow("job type");
  await runnerCall(owner, "submit", action);
  expect((await runnerCall(device, "next", {})).task).toEqual(action);
  const db = new Database(join(dir, "server", "shed.sqlite"));
  try {
    db.exec(
      "CREATE TRIGGER blocked BEFORE DELETE ON runners BEGIN SELECT RAISE(ABORT, 'busy'); END",
    );
    await expect(runnerCall(owner, "revoke", { id })).rejects.toThrow();
    expect((await runnerCall(owner, ""))[0]).toMatchObject({
      limit: "actions",
      scope: "actions",
      approved: true,
    });
    db.exec("DROP TRIGGER blocked");
  } finally {
    db.close();
  }
  await runnerCall(owner, "revoke", { id });
  await expect(runnerCall(device, "next", {})).rejects.toThrow("Pair");
  const second = await redeem(await pair(), "both");
  const grant = (scope: string) =>
    runnerCall(owner, "approve", { id: second.id, scope });
  await grant("agents");
  await expect(
    runnerCall(owner, "submit", {
      ...action,
      id: crypto.randomUUID(),
      device: second.id,
    }),
  ).rejects.toThrow("job type");
  const jobId = crypto.randomUUID();
  await runnerCall(owner, "submit", { ...agent, device: second.id, id: jobId });
  await grant("actions");
  expect((await runnerCall(owner, "status", { id: jobId })).state).toBe(
    "cancelled",
  );
});
test("build pairing reserves a single device and cannot grant agents", async () => {
  const owner = setup();
  const client = { ...owner, key: "" };
  const issue = () => runnerCall(owner, "pair", { scope: "actions" });
  const ticket = await issue();
  const data = {
    code: ticket.code,
    name: "Builder",
    platform: "linux",
    actions: ["Check"],
  };
  await expect(runnerCall(client, "redeem", data)).rejects.toThrow(
    "permissions",
  );
  await expect(
    runnerCall(client, "redeem", { ...data, limit: "agents" }),
  ).rejects.toThrow("permissions");
  expect(await runnerCall(owner, "")).toEqual([]);
  const runner = await runnerCall(client, "redeem", {
    ...data,
    limit: "actions",
  });
  expect(runner.id).toBe(ticket.deviceId);
  expect((await runnerCall(owner, ""))[0]).toMatchObject({
    approved: false,
    scope: "actions",
  });
  await expect(
    runnerCall(client, "redeem", { ...data, limit: "actions" }),
  ).rejects.toThrow("already used");
  await expect(
    runnerCall(owner, "approve", { id: runner.id, scope: "both" }),
  ).rejects.toThrow("capability");
  const second = await issue();
  expect(await runnerCall(owner, "cancel-pair", { code: second.code })).toEqual(
    { removed: true },
  );
  await expect(
    runnerCall(client, "redeem", {
      ...data,
      code: second.code,
      limit: "actions",
    }),
  ).rejects.toThrow("already used");
  const expired = await issue();
  const db = new Database(join(dir, "server", "shed.sqlite"));
  try {
    db.query("UPDATE runner_invites SET expires=0 WHERE device=?").run(
      expired.deviceId,
    );
  } finally {
    db.close();
  }
  await expect(
    runnerCall(client, "redeem", {
      ...data,
      code: expired.code,
      limit: "actions",
    }),
  ).rejects.toThrow("expired");
  expect(
    (await runnerCall<Device[]>(owner, "")).some(
      (d) => d.id === expired.deviceId,
    ),
  ).toBe(false);
});
test("idle runners wake for work and reauthenticate before receiving it", async () => {
  const owner = setup();
  const { code } = await runnerCall(owner, "pair", {});
  const { id, key } = await runnerCall({ ...owner, key: "" }, "redeem", {
    code,
    name: "Linux",
    platform: "linux",
    actions: ["Build"],
  });
  const runner = { url: owner.url, key };
  expect(await runnerCall(runner, "next", { wait: true })).toMatchObject({
    approved: false,
  });
  await runnerCall(owner, "approve", { id });
  expect((await runnerCall(runner, "next", {})).pollAgain).toBeUndefined();
  const wait = () => [
    runnerCall(runner, "next", { wait: true }),
    runnerCall(runner, "next", { wait: true }),
  ];
  const started = performance.now();
  const waiting = wait();
  expect((await Promise.race(waiting)).pollAgain).toBeUndefined();
  const job = {
    device: id,
    id: crypto.randomUUID(),
    head: "0".repeat(40),
    tree: "0".repeat(40),
    patch: "",
    kind: "action",
    action: "Build",
  };
  await runnerCall(owner, "submit", job);
  expect((await Promise.all(waiting)).find((r) => r.pollAgain)).toEqual({
    approved: true,
    task: null,
    pollAgain: true,
  });
  expect(performance.now() - started).toBeLessThan(1500);
  expect((await runnerCall(runner, "next", { wait: true })).task.id).toBe(
    job.id,
  );
  await runnerCall(owner, "cancel", { id: job.id });
  expect(
    (await runnerCall(runner, "next", { wait: true, checkVersion: 1 }))
      .pollAgain,
  ).toBeUndefined();
  const revoking = performance.now();
  const revoked = wait();
  expect((await Promise.race(revoked)).pollAgain).toBeUndefined();
  await runnerCall(owner, "revoke", { id });
  expect((await Promise.all(revoked)).find((r) => r.cancel)).toEqual({
    approved: false,
    cancel: true,
  });
  expect(performance.now() - revoking).toBeLessThan(1500);
  await expect(runnerCall(runner, "next", { wait: true })).rejects.toThrow(
    "revoked",
  );
});
test("one-use pairing, per-runner access and cancellation", async () => {
  const owner = setup();
  const anonymous = { ...owner, key: "" };
  const res = await fetch(owner.url + "/v1/keys", {
    method: "POST",
    headers: { authorization: "Bearer " + owner.key },
    body: JSON.stringify({ label: "Reviewer" }),
  });
  const member = (await res.json()) as { id: string; key: string };
  expect(member.key).toBeTruthy();
  const guest = { url: owner.url, key: member.key };
  await expect(runnerCall(anonymous, "pair", {})).rejects.toThrow();
  await expect(runnerCall(guest, "pair", {})).rejects.toThrow();
  const { code } = await runnerCall(owner, "pair", {});
  const redeem = {
    code,
    name: "Windows",
    platform: "win32",
    actions: ["Test"],
    builds: ["Test"],
  };
  const { id, key } = await runnerCall(anonymous, "redeem", redeem);
  const runner = { url: owner.url, key };
  const oldRunner = await fetch(owner.url + "/v1/runners/next", {
    method: "POST",
    headers: { authorization: "Bearer " + key },
    body: "{}",
  });
  expect(oldRunner.status).toBe(426);
  expect((await runnerCall(owner, ""))[0]).toMatchObject({
    release: VERSION.release,
    protocol: VERSION.protocol,
    compatible: true,
  });
  await expect(runnerCall(anonymous, "redeem", redeem)).rejects.toThrow();
  expect(await runnerCall(runner, "next", {})).toMatchObject({
    approved: false,
  });
  await expect(runnerCall(runner, "")).rejects.toThrow();
  await expect(runnerCall(guest, "approve", { id })).rejects.toThrow();
  const job = {
    device: id,
    id: crypto.randomUUID(),
    head: "0".repeat(40),
    tree: "0".repeat(40),
    patch: "",
    kind: "action",
    action: "Test",
  };
  await expect(runnerCall(owner, "submit", job)).rejects.toThrow();
  await runnerCall(owner, "approve", { id });
  expect(await runnerCall(guest, "")).toEqual([]);
  await expect(runnerCall(guest, "submit", job)).rejects.toThrow();
  await expect(
    runnerCall(owner, "submit", { ...job, action: "not available" }),
  ).rejects.toThrow();
  await expect(
    runnerCall(owner, "submit", { ...job, expectsZip: false }),
  ).rejects.toThrow("output settings changed");
  const lost = { ...job, kind: "action" as const, id: crypto.randomUUID() };
  const proxy = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/v1/version") return fetch(owner.url + path);
      const response = await fetch(owner.url + path, {
        method: "POST",
        headers: { authorization: "Bearer " + owner.key },
        body: await req.arrayBuffer(),
      });
      if (path.endsWith("/submit") && response.ok) {
        await response.arrayBuffer();
        return new Response(null, { status: 502 });
      }
      return response;
    },
  });
  try {
    await expect(
      submitRunner({ ...owner, url: proxy.url.origin }, lost),
    ).rejects.toThrow();
    expect((await runnerCall(owner, "status", { id: lost.id })).state).toBe(
      "cancelled",
    );
  } finally {
    await proxy.stop(true);
  }
  await runnerCall(owner, "submit", job);
  await expect(
    runnerCall(owner, "submit", { ...job, id: crypto.randomUUID() }),
  ).rejects.toThrow();
  expect((await runnerCall(runner, "next", {})).task).toEqual(job);
  expect((await runnerCall(runner, "next", {})).task).toEqual(job);
  const ack = { id: job.id, claim: "first" };
  expect((await runnerCall(runner, "ack", ack)).accepted).toBe(true);
  expect((await runnerCall(runner, "ack", ack)).accepted).toBe(true);
  expect(
    (await runnerCall(runner, "ack", { ...ack, claim: "duplicate" })).accepted,
  ).toBe(false);
  expect((await runnerCall(runner, "next", {})).task).toBeNull();
  await runnerCall(runner, "progress", {
    id: job.id,
    batch: "legacy",
    events: [],
  });
  const legacy = await runnerCall(owner, "status", { id: job.id });
  expect(legacy.stage).toBeUndefined();
  expect(legacy.state).toBe("running");
  expect(legacy.heartbeatMs).toBeGreaterThanOrEqual(0);
  const progress = {
    id: job.id,
    batch: "one",
    stage: "uploading",
    percent: 42,
    events: [{ text: "ok", type: "tool" }],
  };
  await runnerCall(runner, "progress", progress);
  await runnerCall(runner, "progress", progress);
  const status = { id: job.id };
  const live = await runnerCall(owner, "status", status);
  expect(live).toMatchObject({
    stage: "uploading",
    percent: 42,
    state: "running",
  });
  expect(live.heartbeatMs).toBeGreaterThanOrEqual(0);
  expect(live.result).toEqual({});
  expect((await runnerCall(runner, "ack", ack)).accepted).toBe(true);
  await runnerCall(runner, "progress", {
    id: job.id,
    batch: "two",
    stage: "bad",
    events: [],
  });
  expect((await runnerCall(owner, "status", status)).stage).toBe("uploading");
  expect((await runnerCall(owner, "status", status)).events).toEqual(
    progress.events,
  );
  await expect(runnerCall(guest, "status", status)).rejects.toThrow();
  const badHash = "0".repeat(64);
  const part = (key: string) =>
    request(
      owner.url + "/v1/runners/parts/" + job.id + "/" + badHash,
      { method: "PUT", body: "bytes" },
      key,
    );
  await expect(part(guest.key)).rejects.toThrow("not active");
  await expect(part(runner.key)).rejects.toThrow("checksum");
  await expect(
    runnerCall(runner, "finish", {
      id: job.id,
      result: { build: { name: "test.zip", parts: [badHash] } },
    }),
  ).rejects.toThrow("incomplete");
  expect(await runnerCall(owner, "builds")).toEqual([]);
  await runnerCall(owner, "cancel", status);
  await expect(part(runner.key)).rejects.toThrow("not active");
  expect((await runnerCall(runner, "progress", progress)).cancel).toBe(true);
  await runnerCall(owner, "approve", { id, access: member.id });
  const second = {
    ...job,
    id: crypto.randomUUID(),
    kind: "agent",
    sender: "owner",
    request: {
      provider: "codex",
      prompt: "Review this",
      accounts: { codex: "default" },
    },
  };
  await runnerCall(guest, "submit", second);
  const delivered = await runnerCall(runner, "next", {});
  expect(delivered.sender).toBe(member.id);
  expect(delivered.task.sender).toBeUndefined();
  expect(delivered.task.request.accounts).toBeUndefined();
  await runnerCall(owner, "approve", { id });
  expect((await runnerCall(runner, "next", {})).task).toBeNull();
  expect((await runnerCall(owner, "status", { id: second.id })).state).toBe(
    "cancelled",
  );
  await runnerCall(owner, "revoke", { id });
  await expect(runnerCall(runner, "next", {})).rejects.toThrow();
});

const win = process.platform === "win32";
test("reuse only matches a live prior export by the same sender, project, device and action", async () => {
  const owner = setup();
  const make = async (path: string, data: object) =>
    (
      await request(
        owner.url + "/v1/" + path,
        { method: "POST", body: JSON.stringify(data) },
        owner.key,
      )
    ).json();
  const member = await make("keys", { label: "Studio" });
  const project = await make("projects", { name: "Other" });
  const pair = async (url = owner.url) => {
    const admin = { url, key: owner.key };
    const { code } = await runnerCall(admin, "pair", {});
    const actions = ["Build", "Preview"];
    const { id, key } = await runnerCall({ url, key: "" }, "redeem", {
      code,
      actions,
      builds: actions,
      name: "Lab",
      platform: "linux",
    });
    await runnerCall(admin, "approve", { id, access: member.id });
    return { id, key, url };
  };
  const device = await pair();
  const bytes = zipSync({ "kitchen.pck": new Uint8Array([0, 1, 2]) });
  const part = await hash(new Uint8Array(bytes).buffer);
  const start = async (target = device, key = owner.key, action = "Build") => {
    const who = { key, url: target.url };
    const id = crypto.randomUUID();
    await runnerCall(who, "submit", {
      id,
      device: target.id,
      head: "0".repeat(40),
      tree: "1".repeat(40),
      patch: "",
      kind: "action",
      action,
    });
    const { reuse } = await runnerCall(target, "next", {});
    await runnerCall(target, "ack", { id, claim: crypto.randomUUID() });
    const url = target.url + "/v1/runners/parts/" + id + "/" + part;
    return {
      id,
      reuse,
      probe: async (auth = target.key) =>
        (await request(url, { method: "POST" }, auth)).json(),
      put: () =>
        request(
          url,
          { method: "PUT", body: new Uint8Array(bytes) },
          target.key,
        ),
      cancel: () => runnerCall(who, "cancel", { id }),
      finish: () =>
        runnerCall(target, "finish", {
          id,
          result: { build: { name: "game.zip", parts: [part] } },
        }),
    };
  };
  const initial = await start();
  expect(initial.reuse).toBe(false);
  await initial.put();
  await initial.finish();
  const selected = "builds?job=" + initial.id;
  expect(
    (await runnerCall(owner, selected)).map((row: { id: string }) => row.id),
  ).toEqual([initial.id]);
  expect(await runnerCall({ ...owner, key: member.key }, selected)).toEqual([]);
  expect(await runnerCall(owner, "builds?job=other")).toEqual([]);
  for (const next of [
    () => start(device, member.key),
    () => start(device, owner.key, "Preview"),
    async () => start(await pair()),
    async () => start(await pair(owner.url + project.path)),
  ]) {
    const test = await next();
    expect(test.reuse).toBe(false);
    expect((await test.probe()).reused).toBe(false);
    await test.cancel();
  }
  const next = await start();
  expect(next.reuse).toBe(true);
  await expect(next.probe(owner.key)).rejects.toThrow("not active");
  expect((await next.probe()).reused).toBe(true);
  await next.finish();
  const damaged = await start();
  writeFileSync(join(dir, "server", "files", part), Buffer.alloc(bytes.length));
  expect((await damaged.probe()).reused).toBe(false);
  await damaged.put();
  expect(Buffer.from(readFileSync(join(dir, "server", "files", part)))).toEqual(
    Buffer.from(bytes),
  );
  await damaged.finish();
  const last = await start();
  for (const item of [initial, next, damaged])
    await runnerCall(owner, "remove-build", { id: item.id });
  expect((await last.probe()).reused).toBe(false);
  await last.cancel();
  await expect(last.probe()).rejects.toThrow("not active");
  const expire = await start();
  await expire.put();
  await expire.finish();
  const db = new Database(join(dir, "server", "shed.sqlite"));
  try {
    db.query("UPDATE runner_builds SET expires=0 WHERE job=?").run(expire.id);
  } finally {
    db.close();
  }
  const stale = await start();
  expect(stale.reuse).toBe(false);
  expect((await stale.probe()).reused).toBe(false);
  const schedule = new Database(join(dir, "server", "shed.sqlite"));
  try {
    schedule
      .query("UPDATE runner_jobs SET updated=? WHERE id=?")
      .run(Date.now() - 61000, stale.id);
  } finally {
    schedule.close();
  }
  const stopped = await runnerCall(owner, "status", { id: stale.id });
  expect(stopped).toMatchObject({ state: "failed", result: { expired: true } });
  expect(stopped.heartbeatMs).toBeUndefined();
  expect(
    (
      await runnerCall(device, "progress", {
        id: stale.id,
        batch: "late",
        events: [],
      })
    ).cancel,
  ).toBe(true);
}, 15000);
test("parallel devices keep jobs separate and page logs before the final patch", async () => {
  const owner = setup();
  const pair = async (name: string) => {
    const { code } = await runnerCall(owner, "pair", {});
    const { id, key } = await runnerCall(
      { url: owner.url, key: "" },
      "redeem",
      { code, name, platform: name, actions: ["Build"] },
    );
    await runnerCall(owner, "approve", { id });
    const job = {
      id: crypto.randomUUID(),
      head: "0".repeat(40),
      tree: "1".repeat(40),
      patch: "",
      device: id,
      kind: "action",
      action: "Build",
    };
    await runnerCall(owner, "submit", job);
    const client = { url: owner.url, key };
    expect((await runnerCall(client, "next", {})).task).toEqual(job);
    await runnerCall(client, "ack", { id: job.id, claim: crypto.randomUUID() });
    return { client, id: job.id, device: id };
  };
  const [a, b] = await Promise.all([pair("linux"), pair("macOS")]);
  expect(
    (
      await runnerCall(b.client, "finish", {
        id: a.id,
        result: { text: "wrong runner" },
      })
    ).cancel,
  ).toBe(true);
  for (let i = 1; i <= 9; i++) {
    await runnerCall(a.client, "progress", {
      id: a.id,
      batch: String(i),
      events: [{ type: "tool", text: String(i) }],
    });
  }
  await runnerCall(a.client, "finish", { id: a.id, result: { patch: "ABC" } });
  const first = await runnerCall(owner, "status", { id: a.id });
  expect(first.events).toHaveLength(8);
  expect(first.more).toBe(true);
  expect(first.result).toEqual({});
  const next = await runnerCall(owner, "status", {
    id: a.id,
    after: first.after,
  });
  expect(next.events).toEqual([{ type: "tool", text: "9" }]);
  expect(next.result.patch).toBe("ABC");
  expect(next.more).toBe(false);
  await runnerCall(owner, "revoke", { id: a.device });
  expect(
    (await runnerCall(owner, "status", { id: a.id, after: first.after })).result
      .patch,
  ).toBe("ABC");
  expect((await runnerCall(owner, "status", { id: b.id })).state).toBe(
    "running",
  );
  for (let i = 0; i < 20; i++)
    await runnerCall(b.client, "progress", {
      id: b.id,
      batch: String(i),
      events: [{ type: "tool", text: "x".repeat(240000) }],
    });
  let after = 0,
    warnings = 0;
  for (;;) {
    const page = await runnerCall(owner, "status", { id: b.id, after });
    warnings += page.events.filter(
      (line: { type: string }) => line.type === "warning",
    ).length;
    if (!page.more) break;
    after = page.after;
  }
  expect(warnings).toBe(1);
}, 30000);
test("a fresh builds-only runner pairs and returns a ZIP without Codex or Claude", async () => {
  const owner = setup();
  const repo = join(dir, "project");
  mkdirSync(repo);
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: repo,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  git("init");
  writeFileSync(join(repo, ".gitignore"), "/release.zip\n");
  writeFileSync(join(repo, "scene.txt"), "kitchen");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "Start",
  );
  const head = git("rev-parse", "HEAD"),
    tree = git("rev-parse", "HEAD^{tree}");
  const gitBin = Bun.which("git")!;
  const path = win ? dirname(gitBin) : join(dir, "bin");
  if (!win) {
    mkdirSync(path);
    symlinkSync(gitBin, join(path, "git"));
  }
  for (const cli of ["codex", "claude"])
    expect(Bun.which(cli, { PATH: path })).toBeNull();
  const unavailable = join(dir, "unused-worker.txt");
  writeFileSync(unavailable, "This clean build must not invoke a worker.");
  const { code } = await runnerCall(owner, "pair", {});
  const proc = Bun.spawn(
    [
      process.execPath,
      "sync/runner.ts",
      "--server",
      owner.url,
      "--repo",
      repo,
      "--worker",
      unavailable,
      "--state-dir",
      join(dir, "keys"),
      "--pair-stdin",
      "--allow",
      "actions",
      "--action",
      "Export=git archive --format=zip --output=release.zip HEAD scene.txt",
      "--output",
      "Export=release.zip",
      "--once",
    ],
    {
      env: {
        PATH: path,
        HOME: dir,
        USERPROFILE: dir,
        TEMP: dir,
        TMP: dir,
        TMPDIR: dir,
        SystemRoot: process.env.SystemRoot,
        PATHEXT: process.env.PATHEXT,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 22000,
      stdin: new Blob([code + "\n"]),
    },
  );
  try {
    let device: Device | undefined;
    for (let i = 0; i < 125 && !device; i++) {
      await delay(100);
      if (proc.exitCode !== null)
        throw Error(await new Response(proc.stderr).text());
      device = (await runnerCall<Device[]>(owner, ""))[0];
    }
    if (!device) throw Error("Runner did not register");
    expect(device).toMatchObject({
      approved: false,
      limit: "actions",
      scope: "actions",
      actions: ["Export"],
      builds: ["Export"],
    });
    await runnerCall(owner, "approve", { id: device.id });
    const snapshot = { head, tree, patch: "", device: device.id };
    await expect(
      runnerCall(owner, "submit", {
        ...snapshot,
        id: crypto.randomUUID(),
        kind: "agent",
        request: { provider: "codex", prompt: "blocked" },
      }),
    ).rejects.toThrow("does not allow");
    const id = crypto.randomUUID();
    await runnerCall(owner, "submit", {
      ...snapshot,
      id,
      kind: "action",
      action: "Export",
      expectsZip: true,
    });
    expect(await proc.exited).toBe(0);
    const done = await runnerCall(owner, "status", { id });
    expect(done.state, JSON.stringify(done)).toBe("done");
    const zip = await request(
      owner.url + "/v1/runners/download",
      { method: "POST", body: JSON.stringify({ id }) },
      owner.key,
    );
    expect(
      new TextDecoder().decode(
        unzipSync(new Uint8Array(await zip.arrayBuffer()))["scene.txt"],
      ),
    ).toBe("kitchen");
    expect(git("status", "--short")).toBe("");
  } finally {
    if (proc.exitCode === null) proc.kill();
    await proc.exited;
  }
}, 30000);

const live = process.env.SHED_RUNNER_LIVE === "codex";
const worker = resolve(
  process.env.SHED_WORKER ||
    "src-tauri/target/debug/shed-agent" + (win ? ".exe" : ""),
);
if ((process.env.SHED_WORKER || live) && !existsSync(worker))
  throw Error("Build shed-agent first or set SHED_WORKER to its path.");
test.skipIf(!existsSync(worker))(
  "provider sign-ins, probes and sign-outs use separate local profile homes",
  () => {
    setup();
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const extension = win ? ".exe" : "";
    const codex = join(bin, "codex" + extension);
    execFileSync(
      "rustc",
      ["--edition", "2021", "tests/provider.rs", "-o", codex],
      { stdio: "pipe" },
    );
    copyFileSync(codex, join(bin, "claude" + extension));
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH"),
      ),
      SHED_FIXTURE: dir,
      SHED_ACCOUNTS: dir,
      SHED_EXPECT_PROFILE: "account-studio",
      OPENAI_API_KEY: "fixture",
      ANTHROPIC_API_KEY: "fixture",
      CLAUDE_CODE_OAUTH_TOKEN: "fixture",
      PATH: bin,
    };
    const run = (...args: string[]) =>
      execFileSync(worker, args, { env, encoding: "utf8", stdio: "pipe" });
    for (const name of ["codex", "claude"]) {
      expect(run("--login", name, "--account", "studio")).toContain(
        "Verified fixture",
      );
      expect(() => run("--login", name, "--account", "../other")).toThrow();
    }
    writeFileSync(
      join(dir, "active.json"),
      JSON.stringify({ codex: "studio", claude: "studio" }),
    );
    const status = JSON.parse(run("--status"));
    for (const name of ["codex", "claude"]) {
      expect(status[name]).toMatchObject({
        profile: "studio",
        loggedIn: true,
        version: "Shed test CLI",
      });
      expect(run("--logout", name, "--account", "studio")).toContain(
        "Verified fixture",
      );
    }
  },
  30000,
);
test.skipIf(!existsSync(worker))(
  "CLI runs an approved action against uncommitted changes and returns a checked patch",
  async () => {
    const owner = setup();
    const local = join(dir, "local"),
      remote = join(dir, "runner"),
      bin = join(dir, "bin");
    mkdirSync(local);
    mkdirSync(bin);
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    git(local, "init");
    writeFileSync(join(local, "seed.txt"), "start\n");
    writeFileSync(join(local, ".gitignore"), "/release/\n");
    git(local, "add", ".");
    git(
      local,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-m",
      "Start",
    );
    git(dir, "clone", local, remote);
    const nested = join(remote, "nested");
    mkdirSync(nested);
    await expect(
      runRunner([
        "--server",
        owner.url,
        "--repo",
        nested,
        "--worker",
        worker,
        "--state-dir",
        join(dir, "keys"),
      ]),
    ).rejects.toThrow("root folder");
    const alias = join(dir, "alias");
    symlinkSync(remote, alias, win ? "junction" : "dir");
    await expect(
      runRunner([
        "--server",
        owner.url,
        "--repo",
        remote,
        "--worker",
        worker,
        "--state-dir",
        join(alias, "keys"),
      ]),
    ).rejects.toThrow("outside the Git checkout");
    writeFileSync(join(local, "seed.txt"), "local edits\n");
    const operation = (op: string, input: object = {}) =>
      JSON.parse(
        execFileSync(worker, ["--repo", local, "--git", op], {
          input: JSON.stringify(input) + "\n",
          encoding: "utf8",
        }),
      );
    const snapshot = operation("runnerSnapshot");
    const { code } = await runnerCall(owner, "pair", {});
    let progress = 0,
      uploaded = 0,
      finish = 0;
    let refuseBuild = false;
    const proxy = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        const body = await request.arrayBuffer();
        if (path.endsWith("/progress") && ++progress <= 3) {
          if (progress === 1) {
            await host.close();
            host = startSync({
              SHED_DATA: join(dir, "server"),
              SHED_OWNER_KEY: owner.key,
              SHED_PORT: "0",
            });
            owner.url = host.server.url.origin;
          }
          return new Response(null, { status: 503 });
        }
        if (path.includes("/runners/parts/") && refuseBuild)
          return new Response(null, { status: 413 });
        if (path.includes("/runners/parts/") && ++uploaded === 1)
          return new Response(null, { status: 503 });
        const deliver = path.endsWith("/finish");
        if (deliver && ++finish === 1)
          return new Response(null, { status: 503 });
        const response = await fetch(owner.url + path, {
          method: request.method,
          headers: {
            authorization: request.headers.get("authorization") || "",
            "content-type": "application/json",
            "x-shed-protocol": request.headers.get("x-shed-protocol") || "",
            "x-shed-version": request.headers.get("x-shed-version") || "",
          },
          body: request.method === "GET" ? undefined : body,
        });
        if (deliver && finish === 2) {
          await response.arrayBuffer();
          return new Response(null, { status: 503 });
        }
        return response;
      },
    });
    const action = win
      ? 'type "seed.txt" && copy "seed.txt" "proof copy.txt" && move "proof copy.txt" proof.txt && mkdir release && copy seed.txt release\\game.txt'
      : "cat seed.txt && cp seed.txt proof.txt && mkdir release && cp seed.txt release/game.txt";
    const run = (env?: NodeJS.ProcessEnv) =>
      Bun.spawn(
        [
          process.execPath,
          "sync/runner.ts",
          "--server",
          proxy.url.origin,
          "--repo",
          remote,
          ...(env ? [] : ["--pair-stdin", "--name", "Test computer"]),
          "--state-dir",
          join(dir, "keys"),
          "--worker",
          worker,
          ...(env
            ? []
            : ["--action", "Verify=" + action, "--output", "Verify=release"]),
          "--once",
        ],
        {
          stdout: "pipe",
          stderr: "pipe",
          stdin: env ? "ignore" : new Blob([code + "\n"]),
          env: { ...(env ?? process.env), TEMP: dir, TMP: dir, TMPDIR: dir },
        },
      );
    let proc = run();
    try {
      let device: Device | undefined;
      for (let i = 0; i < 60 && !device; i++) {
        await delay(100);
        if (proc.exitCode !== null)
          throw Error(await new Response(proc.stderr).text());
        device = (await runnerCall<Device[]>(owner, ""))[0];
      }
      if (!device) throw Error("CLI not registered");
      await runnerCall(owner, "approve", { id: device.id });
      for (let attempts = 0; attempts < 60; attempts++) {
        if ((await runnerCall(owner, ""))[0].builds?.includes("Verify")) break;
        await delay(100);
      }
      const id = crypto.randomUUID();
      await runnerCall(owner, "submit", {
        ...snapshot,
        id,
        device: device.id,
        kind: "action",
        action: "Verify",
      });
      expect((await runnerCall(owner, ""))[0].busy).toBe(true);
      const status = await proc.exited;
      const log = await new Response(proc.stderr).text();
      expect(log.includes(code)).toBe(false);
      expect((await new Response(proc.stdout).text()).includes(code)).toBe(
        false,
      );
      expect(status, log).toBe(0);
      expect(progress, log).toBeGreaterThan(3);
      expect(finish, log).toBe(3);
      const done = await runnerCall(owner, "status", { id });
      expect(done.state, log + JSON.stringify(done)).toBe("done");
      expect(JSON.stringify(done.events)).toContain("local edits");
      expect(JSON.stringify(done.events)).toContain("Uploading build: 100%");
      expect(uploaded).toBeGreaterThan(1);
      const builds = await runnerCall(owner, "builds");
      expect(builds[0].id).toBe(id);
      expect((await runnerCall(owner, ""))[0].busy).toBe(false);
      expect(
        (
          await (
            await request(owner.url + "/v1/playtests", {}, owner.key)
          ).json()
        ).length,
      ).toBe(0);
      const other = await (
        await request(
          owner.url + "/v1/keys",
          { method: "POST", body: JSON.stringify({ label: "Reviewer" }) },
          owner.key,
        )
      ).json();
      const reviewer = { url: owner.url, key: other.key };
      expect(await runnerCall(reviewer, "builds")).toEqual([]);
      await expect(runnerCall(reviewer, "manifest", { id })).rejects.toThrow(
        "unavailable",
      );
      const downloadEvents: number[] = [];
      const parts: Uint8Array[] = [];
      await downloadBuild(
        owner,
        builds[0],
        new AbortController().signal,
        async (chunk) => {
          parts.push(chunk);
        },
        (n) => downloadEvents.push(n),
      );
      expect(downloadEvents).toEqual([100]);
      expect(unzipSync(Buffer.concat(parts))["game.txt"]).toBeDefined();
      const privateDownload = (key: string) =>
        request(
          owner.url + "/v1/runners/download",
          { method: "POST", body: JSON.stringify({ id }) },
          key,
        );
      await expect(privateDownload(reviewer.key)).rejects.toThrow(
        "unavailable",
      );
      const privateBytes = await (
        await privateDownload(owner.key)
      ).arrayBuffer();
      expect(privateBytes.byteLength).toEqual(builds[0].bytes);
      expect(unzipSync(new Uint8Array(privateBytes))["game.txt"]).toBeDefined();
      await expect(
        runnerCall(reviewer, "link", { id, days: 1 }),
      ).rejects.toThrow("unavailable");
      const { token } = await runnerCall(owner, "link", { id, days: 1 });
      const archive = await fetch(
        owner.url + "/v1/playtests/" + token + "/download",
      );
      expect(archive.status).toBe(200);
      expect(
        Buffer.from(
          unzipSync(new Uint8Array(await archive.arrayBuffer()))["game.txt"],
        )
          .toString()
          .trim(),
      ).toBe("local edits");
      operation("runnerApply", { ...snapshot, patch: done.result.patch });
      expect(readFileSync(join(local, "proof.txt"), "utf8").trim()).toBe(
        "local edits",
      );
      expect(git(remote, "status", "--short")).toBe("");
      expect(
        git(remote, "worktree", "list", "--porcelain").match(/^worktree /gm),
      ).toHaveLength(1);
      const state = join(dir, "keys", readdirSync(join(dir, "keys"))[0]);
      if (!win) expect(statSync(state).mode & 0o777).toBe(0o600);
      const credential = JSON.parse(readFileSync(state, "utf8"));
      expect(credential.actions).toEqual(["Verify=" + action]);
      expect(credential.outputs).toEqual(["Verify=release"]);
      await expect(
        request(
          owner.url + "/v1/runners/parts/" + id + "/" + "0".repeat(64),
          { method: "PUT", body: "x" },
          credential.key,
        ),
      ).rejects.toThrow("not active");
      const paired = { url: owner.url, key: credential.key };
      await runnerCall(paired, "next", { actions: ["Server override"] });
      expect((await runnerCall(owner, ""))[0].actions).toEqual([
        "Server override",
      ]);
      proc = run(process.env);
      for (let i = 0; i < 60; i++) {
        await delay(100);
        if ((await runnerCall(owner, ""))[0].actions[0] === "Verify") break;
      }
      expect((await runnerCall(owner, ""))[0].actions).toEqual(["Verify"]);
      const resumed = crypto.randomUUID();
      await runnerCall(owner, "submit", {
        ...snapshot,
        id: resumed,
        device: device.id,
        kind: "action",
        action: "Verify",
      });
      expect(await proc.exited).toBe(0);
      expect((await runnerCall(owner, "status", { id: resumed })).state).toBe(
        "done",
      );
      refuseBuild = true;
      proc = run(process.env);
      const refused = crypto.randomUUID();
      await runnerCall(owner, "submit", {
        ...snapshot,
        id: refused,
        device: device.id,
        kind: "action",
        action: "Verify",
      });
      expect(await proc.exited).toBe(0);
      const receipt = await runnerCall(owner, "status", { id: refused });
      expect(receipt.state).toBe("done");
      expect(receipt.result.buildError).toContain("413");
      expect(receipt.result.patch).toBe(done.result.patch);
      const retained = git(remote, "worktree", "list", "--porcelain")
        .split("\n")
        .filter((x) => x.startsWith("worktree "))[1]
        ?.slice(9);
      expect(sameDirectory(dirname(dirname(retained)), dir)).toBe(true);
      expect(existsSync(join(retained, "release", "game.txt"))).toBe(true);
      git(remote, "worktree", "remove", "--force", retained);
      refuseBuild = false;
      writeFileSync(
        state,
        JSON.stringify({
          ...credential,
          actions: [
            "Verify=" +
              (win ? "copy seed.txt proof.txt" : "cp seed.txt proof.txt"),
          ],
        }),
      );
      proc = run(process.env);
      const missing = crypto.randomUUID();
      await runnerCall(owner, "submit", {
        ...snapshot,
        id: missing,
        device: device.id,
        kind: "action",
        action: "Verify",
      });
      expect(await proc.exited).toBe(0);
      const missingResult = await runnerCall(owner, "status", { id: missing });
      expect(missingResult.state).toBe("done");
      expect(missingResult.result.buildError).toContain("Build output missing");
      expect(missingResult.result.patch).toBe(done.result.patch);
      writeFileSync(state, JSON.stringify(credential));
      await runnerCall(owner, "remove-build", { id });
      await expect(privateDownload(owner.key)).rejects.toThrow("unavailable");
      const interrupted = crypto.randomUUID();
      const attrs = join(remote, ".git", "info", "attributes");
      const started = join(remote, ".git", "slow-checkout").replaceAll(
        "\\",
        "/",
      );
      writeFileSync(attrs, "seed.txt filter=slow\n");
      git(
        remote,
        "config",
        "filter.slow.smudge",
        "echo ready > '" + started + "'; sleep 12; cat",
      );
      proc = run(process.env);
      await runnerCall(owner, "submit", {
        ...snapshot,
        id: interrupted,
        device: device.id,
        kind: "action",
        action: "Verify",
      });
      for (let i = 0; i < 100 && !existsSync(started); i++) await delay(100);
      expect(existsSync(started)).toBe(true);
      await runnerCall(owner, "cancel", { id: interrupted });
      const stopped = await Promise.race([
        proc.exited,
        delay(8000).then(() => -1),
      ]);
      expect(stopped).toBe(0);
      expect(
        git(remote, "worktree", "list", "--porcelain").match(/^worktree /gm),
      ).toHaveLength(1);
      writeFileSync(attrs, "");
      git(remote, "config", "--unset", "filter.slow.smudge");
      if (live) {
        const next = crypto.randomUUID();
        const original = operation("runnerSnapshot");
        proc = run(process.env);
        await runnerCall(owner, "submit", {
          ...original,
          id: next,
          device: device.id,
          kind: "agent",
          request: {
            provider: "codex",
            effort: "low",
            prompt:
              "In this disposable test directory, use apply_patch to add a new file runner-check.txt containing only the exact text local-playtest. Do not edit any other files, access external data or commit. Reply with done.",
          },
        });
        const exit = await proc.exited;
        const log = await new Response(proc.stderr).text();
        expect(exit, log).toBe(0);
        let done = await runnerCall(owner, "status", { id: next });
        while (done.more)
          done = await runnerCall(owner, "status", {
            id: next,
            after: done.after,
          });
        expect(done.state, log + String(done.result?.error || "")).toBe("done");
        expect(done.result.patch, done.result.text).toBeTruthy();
        operation("runnerApply", { ...original, patch: done.result.patch });
        expect(
          readFileSync(join(local, "runner-check.txt"), "utf8").trim(),
        ).toBe("local-playtest");
        expect(git(remote, "status", "--short")).toBe("");
        console.log("Live Codex runner patch applied to caller checkout");
      } else if (win) {
        const codex = join(bin, "codex.exe");
        execFileSync(
          "rustc",
          ["--edition", "2021", "tests/provider.rs", "-o", codex],
          { stdio: "pipe" },
        );
        const gitPath = Bun.which("git")!;
        const env = {
          ...Object.fromEntries(
            Object.entries(process.env).filter(
              ([k]) => k.toUpperCase() !== "PATH",
            ),
          ),
          HOME: dir,
          USERPROFILE: dir,
          CODEX_HOME: dir,
          SHED_FIXTURE: dir,
          PATH: [
            bin,
            dirname(gitPath),
            join(process.env.SystemRoot!, "System32"),
          ].join(delimiter),
        };
        expect(Bun.which("codex", { PATH: env.PATH })?.toLowerCase()).toBe(
          codex.toLowerCase(),
        );
        const isolated = join(dir, "eof");
        mkdirSync(isolated);
        const orphan = Bun.spawn([worker, "--repo", local], {
          env: { ...env, SHED_FIXTURE: isolated },
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
        });
        try {
          orphan.stdin.write(
            JSON.stringify({
              id: crypto.randomUUID(),
              provider: "codex",
              prompt: "Inspect kitchen",
            }) + "\n",
          );
          await orphan.stdin.flush();
          const marker = join(isolated, "process-1");
          for (let i = 0; i < 100 && !existsSync(marker); i++) await delay(100);
          expect(existsSync(marker)).toBe(true);
          orphan.stdin.end();
          expect(
            await Promise.race([orphan.exited, delay(8000).then(() => -1)]),
          ).toBe(0);
          expect(await new Response(orphan.stdout).text()).toContain(
            '"cancelled":true',
          );
        } finally {
          if (orphan.exitCode === null) orphan.kill();
        }

        proc = run(env);
        const next = crypto.randomUUID();
        const original = operation("runnerSnapshot");
        await runnerCall(owner, "submit", {
          ...original,
          id: next,
          device: device.id,
          kind: "agent",
          request: {
            provider: "codex",
            prompt: "Inspect kitchen",
            attachments: [{ name: "notes.txt", data: btoa("read me") }],
          },
        });
        for (let i = 0; i < 150; i++) {
          const current = await runnerCall(owner, "status", { id: next });
          if (
            current.state === "failed" ||
            JSON.stringify(current.events).includes("inspect kitchen")
          )
            break;
          await delay(200);
        }
        await runnerCall(owner, "cancel", { id: next });
        const code = await proc.exited;
        const output = await new Response(proc.stderr).text();
        expect(code, output).toBe(0);
        const completed = await runnerCall(owner, "status", { id: next });
        expect(completed.state, output + JSON.stringify(completed)).toBe(
          "cancelled",
        );
        expect(JSON.stringify(completed.events)).toContain("inspect kitchen");
        expect(completed.events).toContainEqual(
          expect.objectContaining({
            callId: "inspect-1",
            exitCode: 0,
            detail: expect.stringContaining("Lighting setup ready"),
          }),
        );
        expect(JSON.stringify(completed.events)).not.toContain(
          "private-kitchen-value",
        );
        expect(readFileSync(join(dir, "input-1"), "utf8")).toContain(
          "notes.txt",
        );
        const claude = join(bin, "claude.exe");
        copyFileSync(codex, claude);
        expect(Bun.which("claude", { PATH: env.PATH })?.toLowerCase()).toBe(
          claude.toLowerCase(),
        );
        proc = run(env);
        const delegation = crypto.randomUUID();
        await runnerCall(owner, "submit", {
          ...original,
          id: delegation,
          device: device.id,
          kind: "agent",
          request: {
            provider: "codex",
            prompt: "Delegate lighting review",
            subagents: true,
            history: [{ role: "user", text: "agent-only-notes" }],
            attachments: [
              { name: "light.txt", data: btoa("first") },
              { name: "private.txt", data: btoa("second") },
            ],
          },
        });
        expect(await proc.exited).toBe(0);
        const report = await runnerCall(owner, "status", { id: delegation });
        expect(report.state, JSON.stringify(report)).toBe("done");
        expect(report.result.text).toBe("Review came back.");
        expect(report.events).toContainEqual(
          expect.objectContaining({
            type: "subagent",
            status: "completed",
            text: "Claude Code: fixture-sunrise",
          }),
        );
        expect(JSON.stringify(report.events)).not.toContain("SHED_DELEGATE");
      }
    } finally {
      proc.kill();
      await proc.exited;
      await proxy.stop(true);
    }
  },
  live ? 180000 : 90000,
);

test("a background process cannot hold a completed checkout open", async () => {
  setup();
  const code = `const child=require("node:child_process").spawn(process.execPath,["-e","setTimeout(()=>{},6000)"],{stdio:["ignore","inherit","inherit"]});child.unref();console.log("ready")`;
  const start = Date.now();
  expect(
    await runGitProcess(process.execPath, ["-e", code], process.cwd()),
  ).toBe("ready");
  expect(Date.now() - start).toBeLessThan(5000);
}, 10000);

test("build transfer retries a socket reset and rate limit, then cancels between verified parts", async () => {
  setup();
  const previous = globalThis.fetch;
  const data = new Uint8Array(8388609);
  data.set([80, 75, 3, 4]);
  const cancelled = new AbortController();
  let attempts = 0;
  const seen: string[] = [];
  try {
    globalThis.fetch = (async (url: string) => {
      if (++attempts === 1)
        throw Object.assign(Error("reset"), { code: "ECONNRESET" });
      if (attempts === 2) return new Response(null, { status: 429 });
      const id = url.split("/").pop()!;
      seen.push(id);
      return Response.json({ id }, { headers: serverHeaders });
    }) as typeof fetch;
    const file = new File([data], "test.zip");
    const transfer = () =>
      uploadBuild(
        file,
        "http://127.0.0.1/",
        "fixture",
        cancelled.signal,
        () => {},
      );
    const result = await transfer();
    expect(result.parts.length).toBe(2);
    expect(result.parts).toEqual(seen);
    expect(attempts).toBe(4);
    await expect(
      uploadBuild(file, "http://127.0.0.1/", "fixture", cancelled.signal, () =>
        cancelled.abort(),
      ),
    ).rejects.toThrow();
    expect(attempts).toBe(5);
  } finally {
    globalThis.fetch = previous;
  }
}, 10000);
test("one slow probe switches the rest of the build to direct uploads", async () => {
  const sizes: number[] = [];
  setup();
  const previous = globalThis.fetch;
  const data = new Uint8Array(8388609);
  data.set([80, 75, 3, 4]);
  const calls: string[] = [];
  try {
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push(init.method!);
      if (init.method === "POST")
        return new Promise<Response>((_, reject) => {
          init.signal!.addEventListener(
            "abort",
            () => reject(Error("timeout")),
            { once: true },
          );
        });
      sizes.push((init.body as ArrayBuffer).byteLength);
      return Response.json(
        { id: url.split("/").pop() },
        { headers: serverHeaders },
      );
    }) as typeof fetch;
    const result = await uploadBuild(
      new File([data], "test.zip"),
      "http://127.0.0.1/",
      "fixture",
      new AbortController().signal,
      () => {},
      undefined,
      () => {
        throw Error("unexpected reuse");
      },
    );
    expect(result.parts.length).toBe(2);
    expect(calls).toEqual(["POST", "PUT", "PUT"]);
    expect(sizes).toEqual([BUILD_CHUNK, 1]);
  } finally {
    globalThis.fetch = previous;
  }
}, 10000);
test("runner build packages only new regular files in a bounded relative path", async () => {
  setup();
  for (const path of [
    "../bin",
    "C:\\bin",
    "/bin",
    "build/.git",
    "build/../x",
    "build/.env.local",
    "build:secret",
    "build\\..\\x",
    "foo///bar",
    "output/.config",
    "output/env/credentials.json",
    "export/private-key.PEM",
    "export/key.pfx",
    "export/ID_rsa",
  ])
    expect(() => outputPath(path)).toThrow();
  const destination = join(dir, "out.zip"),
    output = join(dir, "export");
  const run = () =>
    archiveOutput(dir, "export", destination, new AbortController().signal);
  await freshOutput(dir, "export");
  await expect(run()).rejects.toThrow("missing");
  mkdirSync(output);
  await expect(freshOutput(dir, "export")).rejects.toThrow("already");
  await expect(run()).rejects.toThrow("empty");
  rmSync(destination);
  const secret = join(dir, "private");
  writeFileSync(secret, "private");
  linkSync(secret, join(output, "shared"));
  await expect(run()).rejects.toThrow("without links");
  rmSync(destination);
  rmSync(join(output, "shared"));
  symlinkSync(
    join(dir, "server"),
    join(output, "linked"),
    win ? "junction" : "dir",
  );
  await expect(run()).rejects.toThrow("without links");
  rmSync(destination);
  mkdirSync(join(dir, "ready"));
  writeFileSync(join(dir, "ready", ".DS_Store"), "skip");
  writeFileSync(join(dir, "ready", "secret_level.pck"), "data");
  writeFileSync(join(dir, "ready", "credentials.js"), "module");
  writeFileSync(join(dir, "ready", "example.exe"), Buffer.alloc(500000, 2));
  const alias = join(dir, "root-alias");
  symlinkSync(dir, alias, win ? "junction" : "dir");
  await archiveOutput(
    alias,
    "ready",
    destination,
    new AbortController().signal,
  );
  expect(unzipSync(readFileSync(destination))["example.exe"].byteLength).toBe(
    500000,
  );
  expect(unzipSync(readFileSync(destination))[".DS_Store"]).toBeUndefined();
});
test("ZIP build entries are inspected without extracting web exports", async () => {
  setup();
  const zip = join(dir, "export.zip");
  const run = () =>
    archiveOutput(
      dir,
      "export.zip",
      join(dir, "copy.zip"),
      new AbortController().signal,
    );
  const data = new Uint8Array([0, 1, 2]);
  writeFileSync(
    zip,
    zipSync({
      "index.html": data,
      "web/game.wasm": data,
      "web/game.pck": [new Uint8Array(600000), { level: 0 }],
    }),
  );
  const copy = await run();
  expect(copy).toBe(join(dir, "copy.zip"));
  writeFileSync(zip, "new contents");
  expect(unzipSync(readFileSync(copy))["web/game.pck"].length).toBe(600000);
  rmSync(copy);
  writeFileSync(zip, zipSync({ a: data, "a/file": data }));
  await expect(run()).rejects.toThrow("Duplicate");
  writeFileSync(zip, zipSync({ "App/a": data, "app/b": data }));
  await expect(run()).rejects.toThrow("Duplicate");
  for (const name of [
    "web/.env",
    "web/.ssh/config",
    "deploy.pem",
    "../test",
    "/absolute",
  ]) {
    writeFileSync(zip, zipSync({ [name]: data }));
    await expect(run()).rejects.toThrow();
  }
  writeFileSync(zip, zipSync({ test: [data, { os: 3, attrs: 0xa1ff << 16 }] }));
  await expect(run()).rejects.toThrow("links");
  writeFileSync(zip, zipSync({ test: data, Test: data }));
  await expect(run()).rejects.toThrow("Duplicate");
  const renamed = zipSync({ game: data });
  renamed.set(Buffer.from(".env"), 30);
  writeFileSync(zip, renamed);
  await expect(run()).rejects.toThrow("Ambiguous");
});
test("downloads reject incorrect data and cancellation before saving", async () => {
  setup();
  const body = new Uint8Array([80, 75, 3, 4, 0]);
  const controller = new AbortController();
  const run = (bytes: Uint8Array) =>
    readPart(
      new Blob([new Uint8Array(bytes)]).stream(),
      5,
      "a".repeat(64),
      true,
      controller.signal,
    );
  await expect(run(body)).rejects.toThrow("verification");
  await expect(run(body.slice(0, 4))).rejects.toThrow("Incomplete");
  await expect(run(new Uint8Array(8))).rejects.toThrow("Unexpected");
  controller.abort();
  await expect(run(body)).rejects.toThrow();
});
test("private downloads resume at the failed part and authenticate each request", async () => {
  const owner = setup();
  const writes: number[] = [];
  const big = new Uint8Array(BUILD_CHUNK + 42);
  big.set([80, 75, 3, 4]);
  const manifest = {
    bytes: big.length,
    name: "Secret-Garden.zip",
    parts: [
      await hash(big.slice(0, BUILD_CHUNK).buffer),
      await hash(big.slice(BUILD_CHUNK).buffer),
    ],
  };
  const seen: number[] = [];
  const prev = globalThis.fetch;
  try {
    globalThis.fetch = (async (url: string, options: RequestInit) => {
      if (
        new Headers(options.headers).get("authorization") !==
        "Bearer " + owner.key
      )
        throw Error("Missing auth");
      if (url.endsWith("/manifest"))
        return Response.json(manifest, { headers: serverHeaders });
      const { part } = JSON.parse(String(options.body));
      seen.push(part);
      if (seen.length === 2) return new Response(null, { status: 503 });
      return new Response(
        big.slice(part * BUILD_CHUNK, (part + 1) * BUILD_CHUNK),
        { headers: serverHeaders },
      );
    }) as typeof fetch;
    await downloadBuild(
      owner,
      {
        ...manifest,
        id: "build",
        revision: "main",
        expires: Date.now() + 10000,
      },
      new AbortController().signal,
      async (chunk) => {
        writes.push(chunk.length);
      },
      () => {},
    );
    expect(seen).toEqual([0, 1, 1]);
    expect(writes).toEqual([BUILD_CHUNK, 42]);
  } finally {
    globalThis.fetch = prev;
  }
}, 10000);

test("runner checks are scoped, bounded and discarded on downgrade or action change", async () => {
  const owner = setup();
  const { code } = await runnerCall(owner, "pair", {});
  const { id, key } = await runnerCall({ ...owner, key: "" }, "redeem", {
    code,
    name: "Workshop",
    platform: "linux",
    actions: ["Package"],
  });
  const poll = (data: object) => runnerCall({ ...owner, key }, "next", data);
  const device = async () => (await runnerCall<Device[]>(owner, ""))[0];
  const check: BuildCheck = {
    git: true,
    checkout: true,
    helper: true,
    lfs: false,
    temporary: true,
    disk: "low",
    tools: [{ name: "godot", found: false }],
  };
  const data = { checkVersion: 1, checkFor: ["Package"], check };
  expect((await poll(data)).approved).toBe(false);
  expect((await device()).check).toBeUndefined();
  await runnerCall(owner, "approve", { id });
  expect((await poll({ checkVersion: 1 })).requestCheck).toBe(true);
  await poll(data);
  const current = await device();
  expect(current.check).toEqual(check);
  const report = actionCheck(current, "Package");
  expect(report?.issues.join(" ")).toContain("godot");
  expect(report?.issues.join(" ")).toContain("2 GiB");
  expect(report?.notes.join(" ")).toContain("LFS");
  for (const bad of [
    { online: false },
    { busy: true },
    { approved: false },
    { compatible: false },
    { checkUntil: 1 },
    { check: undefined },
  ])
    expect(actionCheck({ ...current, ...bad }, "Package")).toBeUndefined();
  expect(actionCheck(current, "Unknown")).toBeUndefined();
  await poll({});
  expect((await device()).check).toBeUndefined();
  for (const bad of [
    { ...check, path: "private" },
    { ...check, tools: [{ name: "private", found: false }] },
    { ...check, tools: [{ name: "bun", found: true, args: "private" }] },
    { ...check, tools: [] },
  ]) {
    await poll({ ...data, check: bad });
    expect((await device()).check).toBeUndefined();
  }
  await poll(data);
  await poll({ checkVersion: 1, actions: ["Test"] });
  await poll(data);
  expect((await device()).check).toBeUndefined();
  await runnerCall(owner, "approve", { id, scope: "agents" });
  expect(
    (await poll({ ...data, checkFor: ["Test"] })).requestCheck,
  ).toBeUndefined();
  expect((await device()).check).toBeUndefined();
});
test("runner probes never run commands or expose arguments", () => {
  setup();
  const report = probeRunner(dir, join(dir, "missing"), [
    "node --private=secret",
    "hidden-tool --secret",
    "./secret-project",
    "bun; secret",
  ]);
  expect(report.checkout).toBe(false);
  expect(report.helper).toBe(false);
  expect(report.tools.map((t) => t?.name ?? null)).toEqual([
    "node",
    null,
    null,
    null,
  ]);
  expect(JSON.stringify(report)).not.toContain("secret");
});
