import { afterEach, expect, test, spyOn } from "bun:test";
import { Database } from "bun:sqlite";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
  linkSync,
  readdirSync,
  renameSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { startSync } from "./server";
import { setupOwner } from "./owner";
import { invitationAddress, localAddress } from "../src/hosts";
import { VERSION, compatible, serverHeaders } from "./version";
import { ProtocolError, SyncClient, checkServer, directory } from "./client";
import { runnerCall, submitRunner } from "./runner-api";
import { MessageStream } from "./stream";
import { localS3, digest } from "./local-s3";
import { bucketSecrets } from "./storage-secrets";
import { AwsClient } from "aws4fetch";

const owner = crypto.randomUUID();
const dirs: string[] = [];
const servers: ReturnType<typeof startSync>[] = [];
let current: ReturnType<typeof startSync>;
let root: string, scope: string;
function init(extra: Record<string, string> = {}, timeout?: number) {
  root = mkdtempSync(join(tmpdir(), "shed-test-"));
  dirs.push(root);
  return serve(extra, undefined, timeout);
}
function serve(
  extra: Record<string, string> = {},
  sessionHash?: string,
  timeout?: number,
) {
  current = startSync(
    {
      SHED_DATA: root,
      SHED_OWNER_KEY: owner,
      SHED_PORT: "0",
      ...extra,
    },
    sessionHash,
    timeout,
  );
  servers.push(current);
  scope = "projects/" + current.project.id + "/";
  return current;
}
afterEach(async () => {
  for (const instance of servers.splice(0)) await instance.close();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 8 });
});
test("an invitation can use a checked public address without sending a key", async () => {
  const host = init();
  const other = init();
  const scoped = "/p/" + host.project.id;
  const origin = host.server.url.origin;
  const address = origin + scoped;
  expect(localAddress(origin)).toBe(true);
  await expect(invitationAddress(address, "")).rejects.toThrow(
    "Test on this computer",
  );
  expect(await invitationAddress(address, "", undefined, true)).toEqual(
    address,
  );
  expect(
    await invitationAddress("https://team.example.org" + scoped, ""),
  ).toEqual("https://team.example.org" + scoped);
  for (const value of [
    "http://domain.example",
    "https://127.0.0.3",
    "https://localhost",
    "https://localhost.",
    "https://dev.localhost",
    "https://127.0.0.2",
    "https://127.1",
    "https://[::1]",
    "https://[::ffff:127.0.0.1]",
    "https://[::]",
    "https://0.0.0.0",
    "https://sync.example" + scoped,
    "https://sync.example?key=abc",
  ])
    await expect(invitationAddress(address, value)).rejects.toThrow("HTTPS");
  const actual = globalThis.fetch;
  const requests: string[] = [];
  try {
    globalThis.fetch = Object.assign(
      async (
        input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        const url = String(input);
        requests.push(url);
        expect(new Headers(init?.headers).get("authorization")).toBeNull();
        return actual(
          url
            .replace("https://sync.example/shed", origin)
            .replace("https://other.example", other.server.url.origin),
          init,
        );
      },
      actual,
    );
    expect(await invitationAddress(address, "https://sync.example/shed")).toBe(
      "https://sync.example/shed" + scoped,
    );
    expect(requests).toEqual([
      address + "/v1/instance",
      "https://sync.example/shed" + scoped + "/v1/instance",
    ]);
    await expect(
      invitationAddress(origin, "https://other.example"),
    ).rejects.toThrow("different");
  } finally {
    globalThis.fetch = actual;
  }
});
function call(
  resource: string,
  method = "GET",
  input?: unknown,
  key: string = owner,
) {
  return fetch(new URL("v1/" + resource, current.server.url), {
    method,
    headers: { Authorization: "Bearer " + key },
    body:
      input instanceof Uint8Array
        ? new Uint8Array(input)
        : JSON.stringify(input),
  });
}
async function request(
  path: string,
  method = "GET",
  input?: unknown,
  key: string = owner,
) {
  const res = await call(path, method, input, key);
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
test("project sign-in checks database, process, membership and project before resuming uploads", async () => {
  const first = init();
  const kitchen = await request("projects", "POST", { name: "Kitchen" });
  const bakery = await request("projects", "POST", { name: "Bakery" });
  const member = await request("keys", "POST", { label: "Studio" });
  const inspect = (
    row: typeof kitchen,
    options: Partial<import("./client").Config> = {},
  ) =>
    new SyncClient({
      url: current.server.url.origin + row.path,
      nickname: "Ana",
      key: member.key,
      deviceId: crypto.randomUUID(),
      projectId: row.id,
      serverId: first.project.id,
      ...options,
    });
  const session = await inspect(kitchen).checkSignIn();
  expect(session.serverId).toBe(first.project.id);
  expect(session.instance).toBe((await request("instance")).instance);
  expect((await inspect(bakery).checkSignIn(session)).keyId).toBe(member.id);
  await expect(
    inspect(bakery, { key: owner }).checkSignIn(session),
  ).rejects.toThrow("identity");
  await expect(
    inspect(bakery, { projectId: kitchen.id }).checkSignIn(session),
  ).rejects.toThrow("identity");
  await expect(
    inspect(bakery, { serverId: crypto.randomUUID() }).checkSignIn(),
  ).rejects.toThrow("identity");
  await servers.pop()!.close();
  serve();
  expect((await inspect(kitchen).checkSignIn()).serverId).toBe(
    first.project.id,
  );
  await expect(inspect(bakery).checkSignIn(session)).rejects.toThrow(
    "identity",
  );
  await request("keys/" + member.id, "DELETE");
  await expect(inspect(bakery).checkSignIn()).rejects.toMatchObject({
    code: 401,
  });
});
test("a fresh owner can publish privately and recover without exposing or trusting the key file", async () => {
  const generated = { SHED_OWNER_KEY: "" };
  const first = init(generated);
  expect(first.generatedOwner).toBe(true);
  const path = join(root, "owner.key");
  const key = readFileSync(path, "utf8");
  const project = await request(
    "projects",
    "POST",
    { name: "Private kitchen" },
    key,
  );
  const member = (await request("keys", "POST", { label: "Studio" }, key)).key;
  expect(
    (await call("projects", "POST", { name: "Other" }, member)).status,
  ).toBe(403);
  expect(
    (await request("projects", "GET", undefined, member)).some(
      (p: { id: string }) => p.id === project.id,
    ),
  ).toBe(true);
  const home = await (await fetch(first.server.url)).text();
  for (const value of [key, member, project.name, project.id, root])
    expect(home.includes(value)).toBe(false);
  await servers.pop()!.close();
  writeFileSync(path, owner);
  expect(serve(generated).generatedOwner).toBe(false);
  expect((await call("session")).status).toBe(401);
  expect((await request("session", "GET", undefined, key)).owner).toBe(true);
  await servers.pop()!.close();
  rmSync(path);
  expect(serve(generated).generatedOwner).toBe(false);
  expect(existsSync(path)).toBe(false);
  expect((await request("session", "GET", undefined, key)).owner).toBe(true);
  await servers.pop()!.close();
  serve();
  expect((await call("session", "GET", undefined, key)).status).toBe(401);
  expect((await request("session")).owner).toBe(true);
});
test("a new server refuses to overwrite an existing owner file or use it for first login", () => {
  root = mkdtempSync(join(tmpdir(), "shed-existing-key-"));
  dirs.push(root);
  const path = join(root, "owner.key");
  writeFileSync(path, owner);
  expect(() => serve({ SHED_OWNER_KEY: "" })).toThrow(
    "No existing key was replaced",
  );
  expect(readFileSync(path, "utf8") === owner).toBe(true);
});
test("a restart promotes only a staged key matching the committed owner", async () => {
  const generated = { SHED_OWNER_KEY: "" };
  init(generated);
  const path = join(root, "owner.key");
  const key = readFileSync(path, "utf8");
  await servers.pop()!.close();
  const planted = "d".repeat(64);
  const fake = path + "." + crypto.randomUUID() + ".tmp";
  const pending = path + "." + crypto.randomUUID() + ".tmp";
  writeFileSync(fake, planted, { mode: 0o600 });
  renameSync(path, pending);
  writeFileSync(path, planted, { mode: 0o600 });
  const notices: string[] = [];
  const report = spyOn(console, "warn").mockImplementation((text) =>
    notices.push(text),
  );
  try {
    expect(serve(generated).generatedOwner).toBe(false);
    expect(notices.some((text) => text.includes("conflicting owner.key"))).toBe(
      true,
    );
    expect(
      notices.some((text) => text.includes(planted) || text.includes(key)),
    ).toBe(false);
  } finally {
    report.mockRestore();
  }
  expect((await call("session", "GET", undefined, planted)).status).toBe(401);
  expect(readFileSync(path, "utf8") === planted).toBe(true);
  expect(existsSync(pending)).toBe(true);
  await servers.pop()!.close();
  rmSync(path);
  expect(serve(generated).generatedOwner).toBe(true);
  expect(existsSync(pending)).toBe(false);
  expect(readFileSync(fake, "utf8") === planted).toBe(true);
  expect(readFileSync(path, "utf8") === key).toBe(true);
  expect((await call("session", "GET", undefined, planted)).status).toBe(401);
  expect((await request("session", "GET", undefined, key)).owner).toBe(true);
});
test("a missing database preserves complete staged keys but never adopts one", async () => {
  root = mkdtempSync(join(tmpdir(), "shed-wrong-volume-"));
  dirs.push(root);
  const staged = () => join(root, "owner.key." + crypto.randomUUID() + ".tmp");
  const original = staged(),
    partial = staged(),
    key = "c".repeat(64);
  writeFileSync(original, key, { mode: 0o600 });
  writeFileSync(partial, key.slice(0, 20), { mode: 0o600 });
  expect(serve({ SHED_OWNER_KEY: "" }).generatedOwner).toBe(true);
  expect(existsSync(partial)).toBe(false);
  expect(readFileSync(original, "utf8") === key).toBe(true);
  expect((await call("session", "GET", undefined, key)).status).toBe(401);
});
test("explicit rotation is independent of staged file scans", async () => {
  init();
  await servers.pop()!.close();
  const db = new Database(join(root, "shed.sqlite"));
  const replacement = crypto.randomUUID();
  try {
    expect(
      setupOwner(db, root, replacement, {
        list: () => {
          throw Error("Read denied");
        },
      }),
    ).toBe(false);
  } finally {
    db.close();
  }
  serve({ SHED_OWNER_KEY: "" });
  expect((await call("session")).status).toBe(401);
  expect((await request("session", "GET", undefined, replacement)).owner).toBe(
    true,
  );
});
test("recovery leaves linked or shared staged keys private and preserves access", async () => {
  const generated = { SHED_OWNER_KEY: "" };
  init(generated);
  await servers.pop()!.close();
  const path = join(root, "owner.key"),
    pending = path + "." + crypto.randomUUID() + ".tmp",
    copy = join(root, "linked");
  renameSync(path, pending);
  const key = readFileSync(pending, "utf8");
  linkSync(pending, copy);
  expect(serve(generated).generatedOwner).toBe(false);
  expect(existsSync(path)).toBe(false);
  expect((await request("session", "GET", undefined, key)).owner).toBe(true);
  await servers.pop()!.close();
  rmSync(copy);
  if (process.platform !== "win32") {
    chmodSync(pending, 0o640);
    expect(serve(generated).generatedOwner).toBe(false);
    expect(existsSync(path)).toBe(false);
    await servers.pop()!.close();
    chmodSync(pending, 0o600);
  }
  expect(serve(generated).generatedOwner).toBe(true);
  expect(readFileSync(path, "utf8") === key).toBe(true);
});
for (const failure of ["insert", "link", "cleanup", "flush"]) {
  test(
    "first boot survives a failed " + failure + " and a restart",
    async () => {
      init();
      await servers.pop()!.close();
      const db = new Database(join(root, "shed.sqlite"));
      const path = join(root, "owner.key");
      const staged = () =>
        readdirSync(root).filter(
          (name) => name.startsWith("owner.key.") && name.endsWith(".tmp"),
        );
      try {
        db.exec("DELETE FROM keys");
        if (failure === "insert")
          db.exec(
            "CREATE TRIGGER reject_owner BEFORE INSERT ON keys BEGIN SELECT RAISE(ABORT,'disk full'); END;",
          );
        let flushes = 0;
        const create = () =>
          setupOwner(db, root, undefined, {
            flush: () => {
              if (++flushes === 2 && failure === "flush")
                throw Object.assign(Error(), { code: "EIO" });
            },
            link:
              failure === "link"
                ? () => {
                    throw Object.assign(Error(), { code: "ENOTSUP" });
                  }
                : linkSync,
            remove: () => {
              throw Object.assign(Error(), { code: "EBUSY" });
            },
          });
        if (failure === "flush")
          expect(create).toThrow(/EIO.*Restart with the same data folder/);
        else if (failure === "cleanup") expect(create()).toBe(true);
        else {
          expect(create).toThrow(
            failure === "link" ? /ENOTSUP.*SHED_OWNER_KEY/ : /Cannot install/,
          );
          expect(
            db.query("SELECT id FROM keys WHERE owner=1").get(),
          ).toBeNull();
          expect(existsSync(path)).toBe(false);
        }
        db.exec("DROP TRIGGER IF EXISTS reject_owner");
      } finally {
        db.close();
      }
      expect(staged()).toHaveLength(1);
      const prior = readFileSync(join(root, staged()[0]), "utf8");
      serve({ SHED_OWNER_KEY: "" });
      const installed = failure === "cleanup" || failure === "flush";
      expect(staged()).toHaveLength(installed ? 0 : 1);
      const active = readFileSync(path, "utf8");
      expect(active === prior).toBe(installed);
      expect((await request("session", "GET", undefined, active)).owner).toBe(
        true,
      );
    },
  );
}
test("owner copies stay scoped, pinned and removable", async () => {
  init();
  const second = await request("projects", "POST", { name: "Side project" });
  const member = (await request("keys", "POST", { label: "Studio" })).key;
  const route = scope + "bundle";
  const project = "projects/" + second.id + "/bundle";
  const head = "a".repeat(40);
  const raw = Buffer.concat([
    Buffer.from(
      "# v2 git bundle\n" + head + " refs/heads/main\n\nPACK\x00\x00\x00\x02",
    ),
    Buffer.alloc(64),
  ]);
  const sha = digest(raw);
  const data = project + "/" + sha;
  expect((await request(project)).copy).toBeNull();
  expect((await call(data, "PUT", raw, member)).status).toBe(403);
  expect((await call(data, "PUT", raw.subarray(0, -1))).status).toBe(422);
  const copy = (await request(data, "PUT", raw)).copy;
  expect(copy).toMatchObject({
    head,
    branch: "main",
    sha,
    size: raw.byteLength,
  });
  expect((await request(project, "GET", undefined, member)).copy).toEqual(copy);
  expect((await request(route)).copy).toBeNull();
  expect((await call(route + "/" + sha)).status).toBe(409);
  expect((await call(data, "GET", undefined, "unknown")).status).toBe(401);
  expect(
    digest(
      new Uint8Array(
        await (await call(data, "GET", undefined, member)).arrayBuffer(),
      ),
    ),
  ).toBe(sha);
  expect((await call(data, "PUT", raw)).status).toBe(409);
  expect((await call(data + "?previous=" + sha, "PUT", raw)).status).toBe(201);
  expect((await call(data, "DELETE", undefined, member)).status).toBe(403);
  expect((await call(data, "DELETE")).status).toBe(200);
  expect((await call(data)).status).toBe(409);
});
test("managed sessions release the backup lock on failed login and expire on restart", async () => {
  init();
  await servers.pop()!.close();
  const token = crypto.randomUUID();
  const session = createHash("sha256").update(token).digest("hex");
  expect(() => serve({ SHED_OWNER_KEY: crypto.randomUUID() }, session)).toThrow(
    "credential",
  );
  serve({}, session);
  expect((await request("session", "GET", undefined, token)).owner).toBe(true);
  await servers.pop()!.close();
  serve();
  expect((await call("session", "GET", undefined, token)).status).toBe(401);
  expect((await request("session")).owner).toBe(true);
});

const profile = {
  branch: "feature/new",
  nickname: "Robin",
  deviceId: "device-1",
  thread: "design",
};
const event = {
  ...profile,
  id: "first",
  kind: "chat",
  payload: { text: "Hello" },
};

test("lost receipts survive a new sign-in without changing the sender or project", async () => {
  init();
  const first = await request("keys", "POST", { label: "First" });
  const second = await request("keys", "POST", { label: "Next" });
  const route = scope + "events";
  const receipt = await request(route, "POST", event, first.key);
  await request("keys/" + first.id, "DELETE");
  expect((await call(route, "POST", event, first.key)).status).toBe(401);
  expect(await request(route, "POST", event, second.key)).toEqual(receipt);
  for (const change of [
    { deviceId: "another" },
    { nickname: "Other" },
    { thread: "test" },
    { branch: "other" },
    { kind: "task" },
    { payload: { text: "Hello", secret: false } },
    { extra: "field" },
  ])
    expect(
      (await call(route, "POST", { ...event, ...change }, second.key)).status,
    ).toBe(409);
  const other = await request("projects", "POST", { name: "Other" });
  const elsewhere = "projects/" + other.id + "/events";
  expect((await call(elsewhere, "POST", event, second.key)).status).toBe(201);
  for (const [path, key, label] of [
    [route, first, "First"],
    [elsewhere, second, "Next"],
  ]) {
    const { events } = await request(path);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ ...event, keyId: key.id, label });
  }
});

test("membership is stamped by the server even when device IDs match", async () => {
  init();
  const grant = await request("keys", "POST", { label: "Studio" });
  await request(
    scope + "events",
    "POST",
    { ...event, keyId: "owner", label: "Owner" },
    grant.key,
  );
  await request(scope + "presence", "POST", profile);
  await request(
    scope + "presence",
    "POST",
    { ...profile, keyId: "owner" },
    grant.key,
  );
  const { events, peers } = await request(scope + "events");
  expect(events[0]).toMatchObject({ keyId: grant.id, label: "Studio" });
  expect(peers.map((p: { keyId: string }) => p.keyId)).toEqual([
    "owner",
    grant.id,
  ]);
  await request(
    scope + "presence/" + profile.deviceId,
    "DELETE",
    undefined,
    grant.key,
  );
  expect((await request(scope + "events")).peers).toHaveLength(1);
});

test("recovery transmits only a message ID for the interrupted thread", async () => {
  init();
  const status = {
    ...event,
    kind: "message-interrupted",
    payload: { id: "run-1" },
  };
  expect(
    (
      await call(scope + "events", "POST", {
        ...status,
        payload: { ...status.payload, text: "private" },
      })
    ).status,
  ).toBe(400);
  expect(
    (await call(scope + "events", "POST", { ...status, thread: undefined }))
      .status,
  ).toBe(400);
  expect((await call(scope + "events", "POST", status)).status).toBe(201);
  expect((await request(scope + "events")).events[0].payload).toEqual({
    id: "run-1",
  });
});

test("live messages grow linearly and oversize transcripts keep their complete archive", async () => {
  const item = {
    role: "assistant",
    text: "",
    state: "working",
    events: [] as { type: string; text: string; id: string }[],
  };
  const stream = new MessageStream();
  const first = stream.capture(item);
  expect(first.payload.append).toBeUndefined();
  let length = 0;
  for (let i = 0; i < 100; i++) {
    item.text += "text";
    item.events.push({ id: "work", type: "tool", text: "read" });
    const delta = stream.capture(item);
    expect(delta.payload.append).toBe(true);
    length += delta.payload.text.length + delta.payload.events.length;
  }
  expect(length).toBe(500);
  item.state = "done";
  expect(stream.capture(item).payload.events).toHaveLength(100);
  item.events[0]!.text = "r".repeat(1500000);
  Object.assign(item.events[0]!, { detail: "local-only" });
  const final = stream.capture(item);
  expect(JSON.stringify(final.payload).length).toBeLessThan(800000);
  const contents = await final.extra[0]!.text();
  expect(contents).not.toContain("local-only");
  expect(JSON.parse(contents).events[0].text).toBe(item.events[0]!.text);
});

test("protocol compatibility is negotiated independently before any secrets or mutations", async () => {
  const normal = init().server.url.origin;
  expect(await checkServer(normal)).toEqual(VERSION);
  expect((await request("session")).version).toEqual(VERSION);
  expect(compatible({ ...VERSION, protocol: 2 })).toBe(true);
  expect(compatible({ ...VERSION, protocol: 2, minimum: 2 })).toBe(false);
  expect(compatible({ ...VERSION, protocol: 1, minimum: 2 })).toBe(false);
  const local = await request("invites", "POST", { label: "Reserved" });
  for (const protocol of ["bad", "2", "0", "1.0"]) {
    const response = await fetch(normal + "/v1/join", {
      method: "POST",
      headers: { "X-Shed-Protocol": protocol },
      body: JSON.stringify({ code: local.code }),
    });
    expect(response.status).toBe(426);
  }
  const fresh = await SyncClient.join(normal, local.code, "Contributor");
  expect(fresh.projectId).toBe(current.project.id);
  let exposed = false;
  let mode = "newer";
  const other = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (
        req.headers.has("authorization") ||
        new URL(req.url).pathname !== "/v1/version" ||
        req.method !== "GET"
      )
        exposed = true;
      if (mode === "old") return new Response(null, { status: 404 });
      if (mode === "legacy")
        return Response.json(
          { error: "Invalid or revoked key." },
          { status: 401 },
        );
      const info = {
        release: "2.0.0+build-1-abcdef123456",
        minimum: mode === "newer" ? 2 : 1,
        protocol: 2,
      };
      return Response.json(mode === "malformed" ? {} : info, {
        headers: {
          ...serverHeaders,
          "X-Shed-Version": info.release,
          "X-Shed-Protocol": "2",
          "X-Shed-Min-Protocol": String(info.minimum),
        },
      });
    },
  });
  try {
    const url = other.url.origin;
    for (mode of ["newer", "malformed", "old", "legacy"]) {
      await expect(
        SyncClient.join(url, "private-code", "Team"),
      ).rejects.toBeInstanceOf(ProtocolError);
      const client = new SyncClient({
        url,
        key: "private-key",
        nickname: "Team",
        deviceId: "device",
      });
      await expect(client.start()).rejects.toBeInstanceOf(ProtocolError);
      await expect(
        submitRunner(client.config, {
          id: "work",
          device: "runner",
          kind: "agent",
          request: { prompt: "private" },
          tree: "",
          head: "",
          patch: "private",
        }),
      ).rejects.toBeInstanceOf(ProtocolError);
      client.stop();
    }
    mode = "compatible";
    expect((await checkServer(url)).protocol).toBe(2);
    expect(await checkServer(normal)).toEqual(VERSION);
    expect(exposed).toBe(false);
  } finally {
    await other.stop(true);
  }
});

test("project pinning, owner-only management, invitations and revocation", async () => {
  init();
  expect((await call("session", "GET", undefined, "bad")).status).toBe(401);
  const blocked = await fetch(new URL("v1/session", current.server.url), {
    headers: {
      Origin: "https://other.invalid",
      Authorization: "Bearer " + owner,
    },
  });
  expect(blocked.status).toBe(403);
  const opts = await fetch(new URL("v1/session", current.server.url), {
    method: "OPTIONS",
    headers: { Origin: "http://tauri.localhost" },
  });
  expect(opts.status).toBe(204);
  expect(opts.headers.get("access-control-allow-origin")).toBe(
    "http://tauri.localhost",
  );
  const session = await request("session");
  expect(session.project.name).toBe("Default");
  expect(session.owner).toBe(true);
  expect((await call("projects/wrong/events")).status).toBe(404);
  const custom = crypto.randomUUID();
  const member = await request("keys", "POST", {
    label: "Studio",
    key: custom,
  });
  expect(member.key).toBe(custom);
  expect(
    (await call("keys", "POST", { label: "Other project member", key: custom }))
      .status,
  ).toBe(409);
  expect((await call("keys", "POST", { label: "bad" }, custom)).status).toBe(
    403,
  );
  const { code } = await request("invites", "POST", { label: "Reviewer" });
  const results = await Promise.all([
    call("join", "POST", { code }, ""),
    call("join", "POST", { code }, ""),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
  const { key, id } = await results.find((r) => r.ok)!.json();
  const keys = await request("keys");
  expect(keys.length).toBe(2);
  expect(JSON.stringify(keys)).not.toContain(key);
  expect((await request("session", "GET", undefined, key)).owner).toBe(false);
  const feed = await request(scope + "events", "GET", undefined, key);
  const waiting = call(
    scope + "events?revision=" + feed.revision + "&wait=2",
    "GET",
    undefined,
    key,
  );
  await Bun.sleep(20);
  await request("keys/" + id, "DELETE");
  expect((await waiting).status).toBe(401);
  expect((await call("session", "GET", undefined, key)).status).toBe(401);
  expect((await call("keys/owner", "DELETE")).status).toBe(404);
});

test("ordered replay, retry, paging and stable identity after restart", async () => {
  const { project } = init();
  expect((await call(scope + "events", "POST", {})).status).toBe(400);
  expect(
    (
      await call(scope + "events", "POST", {
        ...event,
        payload: "x".repeat(1024 * 1024),
      })
    ).status,
  ).toBe(413);
  const write = () => request(scope + "events", "POST", event);
  const first = await Promise.all([write(), write()]);
  expect(first).toEqual([{ seq: 1 }, { seq: 1 }]);
  expect(
    (await call(scope + "events", "POST", { ...event, payload: "mismatch" }))
      .status,
  ).toBe(409);
  for (let i = 2; i <= 101; i++)
    await request(scope + "events", "POST", { ...event, id: "e" + i });
  const page = await request(scope + "events");
  expect(page.events.length).toBe(100);
  expect(page.more).toBe(true);
  const next = await request(scope + "events?after=100");
  expect(next.events[0].seq).toBe(101);
  expect(next.more).toBe(false);
  await servers.pop()!.close();
  serve();
  expect(current.project).toEqual(project);
  expect(await write()).toEqual({ seq: 1 });
  expect((await request(scope + "events?after=100")).events[0]).toMatchObject({
    seq: 101,
    id: "e101",
  });
}, 60_000);

test("live activity, transient presence and media-backed handoff", async () => {
  init();
  const { revision } = await request(scope + "events");
  const waiting = request(scope + "events?revision=" + revision + "&wait=2");
  await Bun.sleep(10);
  await request(scope + "presence", "POST", {
    ...profile,
    x: 0.3,
    y: 0.6,
    typing: "Question",
    files: ["game/plate.glb", ".env.example", "/home/name/config"],
  });
  const feed = await waiting;
  expect(feed.peers[0].typing).toBe("Question");
  expect(feed.peers[0].files).toEqual(["game/plate.glb"]);
  const next = request(scope + "events?revision=" + feed.revision + "&wait=2");
  await request(scope + "presence", "POST", {
    ...profile,
    x: 0.3,
    y: 0.6,
    typing: "Question",
    files: ["game/plate.glb"],
  });
  expect((await next).revision).not.toBe(feed.revision);
  expect(feed.events).toEqual([]);
  await request(scope + "presence/" + profile.deviceId, "DELETE");
  expect((await request(scope + "events")).peers).toEqual([]);
  const bytes = new TextEncoder().encode("a playtest recording");
  const id = createHash("sha256").update(bytes).digest("hex");
  expect(
    (await call(scope + "files/" + id, "PUT", new Uint8Array(4))).status,
  ).toBe(422);
  expect(await request(scope + "files/" + id, "PUT", bytes)).toEqual({
    id,
    size: bytes.length,
  });
  expect((await call(scope + "files/" + id, "PUT", bytes)).status).toBe(200);
  const { revision: r } = await request(scope + "events");
  const live = request(scope + "events?revision=" + r + "&wait=2");
  await Bun.sleep(10);
  const handoff = {
    ...event,
    kind: "handoff",
    payload: { head: "a".repeat(40), branch: profile.branch, files: [{ id }] },
  };
  await request(scope + "events", "POST", handoff);
  expect((await live).events[0]).toMatchObject(handoff);
  await servers.pop()!.close();
  serve();
  const linked = (await request(scope + "events")).events[0].payload.files[0]
    .id;
  expect(await (await call(scope + "files/" + linked)).text()).toBe(
    "a playtest recording",
  );
  expect(
    (await call(scope + "files/" + id, "GET", undefined, "bad")).status,
  ).toBe(401);
});

test("message and entry references require uploaded files", async () => {
  init();
  const bytes = new TextEncoder().encode("preview");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const payload = {
    id: "line",
    title: "Preview",
    text: "A frame",
    role: "assistant",
    events: [{ text: "Capture" }],
    files: [{ hash, name: "image.png" }],
  };
  const row = { ...event, kind: "message", payload };
  expect((await call(scope + "events", "POST", row)).status).toBe(409);
  expect(
    (
      await call(scope + "events", "POST", {
        ...row,
        payload: { ...payload, files: [null] },
      })
    ).status,
  ).toBe(400);
  await request(scope + "files/" + hash, "PUT", bytes);
  expect((await request(scope + "events", "POST", row)).seq).toBe(1);
  for (const type of [
    "handoff",
    "license",
    "task",
    "doc",
    "action",
    "setting",
  ]) {
    const change = {
      ...event,
      id: type,
      kind: "entry",
      payload: {
        id: type,
        title: "Entry",
        body: "Shared state",
        type,
        updated: Date.now(),
        files: [],
      },
    };
    expect((await call(scope + "events", "POST", change)).status).toBe(201);
  }
});

test("private S3 storage with a local protocol fixture", async () => {
  const objects = new Map<string, Uint8Array>();
  const storage = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (!req.headers.get("authorization"))
        return new Response(null, { status: 401 });
      if (req.method === "PUT") {
        objects.set(path, new Uint8Array(await req.arrayBuffer()));
        return new Response(null, { status: 200 });
      }
      const data = objects.get(path);
      return data
        ? new Response(new Uint8Array(data))
        : new Response(null, { status: 404 });
    },
  });
  try {
    init({
      SHED_BUCKET: "test",
      SHED_ACCESS_KEY_ID: "member",
      SHED_SECRET_ACCESS_KEY: crypto.randomUUID(),
      SHED_ENDPOINT: storage.url.href,
    });
    const bytes = new TextEncoder().encode("asset contents");
    const id = createHash("sha256").update(bytes).digest("hex");
    await request(scope + "files/" + id, "PUT", bytes);
    expect([...objects.keys()][0]).toEndWith(
      "/shed/" + current.project.id + "/" + id,
    );
    expect(await (await call(scope + "files/" + id)).text()).toBe(
      "asset contents",
    );
  } finally {
    await storage.stop(true);
  }
});

test("the private local S3 API authenticates requests and rejects stale or altered objects", async () => {
  const folder = mkdtempSync(join(tmpdir(), "shed-s3-local-"));
  dirs.push(folder);
  const s = localS3(folder, "test");
  try {
    const c = new Bun.S3Client(s.config);
    const bytes = new TextEncoder().encode("private object");
    const id = digest(bytes);
    const key = "shed/test/" + id;
    const url = s.config.endpoint + "/shed/" + key;
    expect((await fetch(url)).status).toBe(403);
    const signer = new AwsClient({ ...s.config, service: "s3" });
    const old = await signer.sign(url, {
      aws: { datetime: "20000101T010000Z" },
    });
    expect((await fetch(old)).status).toBe(403);
    const signed = await signer.sign(url);
    expect(
      (await fetch(url.slice(0, -2) + "xy", { headers: signed.headers }))
        .status,
    ).toBe(403);
    await c.write(key, bytes);
    expect(await c.file(key).text()).toBe("private object");
    expect(await c.file(key).exists()).toBe(true);
    expect(
      (await fetch(await signer.sign(url, { method: "PUT", body: "forged" })))
        .status,
    ).toBe(400);
    expect(await c.file(key).text()).toBe("private object");
    const large = new Uint8Array(7 * 1024 * 1024);
    const largeKey = "shed/test/" + digest(large);
    await c.write(largeKey, large, { partSize: 65 * 1024 * 1024 });
    expect((await c.file(largeKey).arrayBuffer()).byteLength).toBe(
      large.length,
    );
  } finally {
    await s.stop();
  }
});

test("write-only storage credentials are bound to project and bucket", () => {
  const folder = mkdtempSync(join(tmpdir(), "shed-sealed-"));
  dirs.push(folder);
  const seal = bucketSecrets(folder, "studio");
  const remote = {
    bucket: "test-bucket",
    endpoint: "https://example.test",
    region: "auto",
    accessKeyId: "studio",
  };
  const secret = crypto.randomUUID();
  const value = seal.seal(remote, secret);
  expect(value).not.toContain(secret);
  expect(seal.open(remote, value)).toBe(secret);
  expect(() => seal.open({ ...remote, bucket: "new-bucket" }, value)).toThrow();
  expect(() => bucketSecrets(folder, "another").open(remote, value)).toThrow();
  expect(() =>
    seal.open(remote, value.slice(0, 8) + "QWERTY" + value.slice(14)),
  ).toThrow();
});

test("owner storage reports separate attachments, builds and shared parts without counting duplicates", async () => {
  init();
  const member = (await request("keys", "POST", { label: "Studio" })).key;
  expect((await call("storage/usage", "GET", undefined, member)).status).toBe(
    403,
  );
  expect((await call("storage/usage", "GET", undefined, "bad")).status).toBe(
    401,
  );
  expect(
    (await request("storage", "GET", undefined, member)).capacity,
  ).toBeUndefined();
  const { capacity } = await request("storage");
  expect(capacity).toHaveProperty("database");
  if (capacity.database) {
    expect(capacity.database.free).toBeGreaterThanOrEqual(0);
    expect(capacity.database.total).toBeGreaterThanOrEqual(
      capacity.database.free,
    );
  }
  const another = await request("projects", "POST", { name: "Bakery" });
  const upload = async (name: string, kind: string, project = scope) => {
    const data = new TextEncoder().encode(name);
    await request(project + kind + "/" + digest(data), "PUT", data);
  };
  await upload("first", "files");
  await upload("first", "files", "projects/" + another.id + "/");
  await upload("second", "parts");
  await upload("one", "files");
  await upload("one", "parts");
  writeFileSync(join(root, "files", "private.txt"), "not a managed file");
  const reports = await Promise.all([
    request("storage/usage"),
    request("storage/usage"),
  ]);
  for (const usage of reports) {
    expect(usage.indexed).toEqual({
      attachments: 5,
      builds: 6,
      shared: 3,
      other: 0,
    });
    expect(usage.objects).toBe(14);
    expect(usage.databases).toBeGreaterThan(0);
    expect(Object.keys(usage).sort()).toEqual([
      "checked",
      "databases",
      "indexed",
      "objects",
    ]);
    for (const hidden of [owner, member, root, another.id, "private.txt"])
      expect(JSON.stringify(usage)).not.toContain(hidden);
  }
  expect(readFileSync(join(root, "files", "private.txt"), "utf8")).toBe(
    "not a managed file",
  );
});
test("usage yields between index pages and an unreadable object size is unknown", async () => {
  init();
  const index = new Database(join(root, "shed.sqlite"));
  try {
    index.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<8192)
      INSERT INTO files SELECT printf('%064x', i),2 FROM n`);
  } finally {
    index.close();
  }
  const directory = join(root, "files", "a".repeat(64));
  mkdirSync(directory);
  const reports = [request("storage/usage"), request("storage/usage")];
  const first = await Promise.race([
    ...reports.map((r) => r.then(() => "scan")),
    request("session").then(() => "session"),
  ]);
  expect(first).toBe("session");
  for (const usage of await Promise.all(reports)) {
    expect(usage.indexed.other).toBe(16384);
    expect(usage.objects).toBeNull();
    expect(usage.databases).toBeGreaterThan(0);
  }
  expect(existsSync(directory)).toBe(true);
});
test("storage verifies remote objects before switching and recovers in both directions", async () => {
  const objects = new Map<string, Uint8Array>();
  const gateway = { bad: false, slow: false, offline: false, hold: false };
  const writing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const host = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (gateway.offline || !req.headers.get("authorization"))
        return new Response(null, { status: 403 });
      if (gateway.slow) await Bun.sleep(100);
      if (req.method === "DELETE") {
        objects.delete(path);
        return new Response(null, { status: 204 });
      }
      if (req.method === "PUT") {
        const value = new Uint8Array(await req.arrayBuffer());
        if (gateway.hold) {
          writing.resolve();
          await release.promise;
        }
        if (gateway.bad) value[0] ^= 1;
        objects.set(path, value);
        return new Response(null, { status: 200 });
      }
      const data = objects.get(path);
      return data
        ? new Response(new Uint8Array(data))
        : new Response(null, { status: 404 });
    },
  });
  try {
    const env = { SHED_ALLOW_LOCAL_S3: "1" };
    init(env);
    const remote = {
      endpoint: host.url.origin,
      bucket: "workshop",
      region: "auto",
      accessKeyId: "member",
      secretAccessKey: crypto.randomUUID(),
    };
    const status = () => request("storage");
    const awaitDone = async () => {
      for (let i = 0; i < 200; i++) {
        const x = await status();
        if (x.migration.state !== "copying") return x;
        await Bun.sleep(10);
      }
      throw Error("Migration did not complete.");
    };
    const put = async (name: string) => {
      const data = new TextEncoder().encode(name);
      const path = scope + "files/" + digest(data);
      await request(path, "PUT", data);
      return path;
    };
    const text = async (path: string) => await (await call(path)).text();
    const member = (await request("keys", "POST", { label: "Studio" })).key;
    expect(await status()).toMatchObject({ active: "local", connected: false });
    const original = await put("first object");
    expect((await call("storage/remote", "PUT", remote, member)).status).toBe(
      403,
    );
    expect(
      (await call("storage/migrate", "POST", { target: "remote" }, member))
        .status,
    ).toBe(403);
    expect(
      (
        await call("storage/remote", "PUT", {
          ...remote,
          endpoint: "http://example.invalid",
        })
      ).status,
    ).toBe(422);
    const connected = await request("storage/remote", "PUT", remote);
    expect(connected).toMatchObject({
      active: "local",
      connected: true,
      remote: { accessKeyId: "member" },
    });
    expect(JSON.stringify(connected)).not.toContain(remote.secretAccessKey);
    expect(
      await (await call("storage", "GET", undefined, member)).text(),
    ).not.toContain(remote.secretAccessKey);
    expect(await text(original)).toBe("first object");
    gateway.slow = true;
    await request("storage/migrate", "POST", { target: "remote" });
    expect(
      (await call("storage/migrate", "POST", { target: "remote" })).status,
    ).toBe(409);
    const pending = new TextEncoder().encode("upload while migrating");
    expect(
      (await call(scope + "files/" + digest(pending), "PUT", pending)).status,
    ).toBe(429);
    await request("storage/cancel", "POST");
    expect(await awaitDone()).toMatchObject({
      active: "local",
      migration: { state: "cancelled" },
    });
    gateway.slow = false;
    gateway.bad = true;
    await request("storage/migrate", "POST", { target: "remote" });
    expect(await awaitDone()).toMatchObject({
      active: "local",
      migration: { state: "failed" },
    });
    expect(await text(original)).toBe("first object");
    gateway.bad = false;
    await request("storage/migrate", "POST", { target: "remote" });
    expect(await awaitDone()).toMatchObject({
      active: "remote",
      migration: { state: "complete", copied: 1 },
    });
    expect((await call("storage/remote", "DELETE")).status).toBe(409);
    expect(
      (await call("storage/remote", "PUT", { ...remote, bucket: "other" }))
        .status,
    ).toBe(422);
    gateway.hold = true;
    const upload = put("second object");
    try {
      await Promise.race([writing.promise, upload]);
      expect(
        (await call("storage/migrate", "POST", { target: "local" })).status,
      ).toBe(409);
      expect(await status()).toMatchObject({ active: "remote", count: 1 });
    } finally {
      release.resolve();
    }
    const next = await upload;
    expect(await status()).toMatchObject({ active: "remote", count: 2 });
    const report = await request("storage/usage");
    expect(report.objects).toBe("first object".length);
    expect(report.indexed.attachments).toBe("first objectsecond object".length);
    for (const hidden of Object.values(remote))
      expect(JSON.stringify(report)).not.toContain(hidden);
    await servers.pop()!.close();
    expect(
      readFileSync(join(root, "shed.sqlite")).includes(
        Buffer.from(remote.secretAccessKey),
      ),
    ).toBe(false);
    const interrupted = new Database(join(root, "shed.sqlite"));
    try {
      interrupted.exec(
        "UPDATE storage SET settings=json_set(settings,'$.migration.state','copying','$.migration.target','local')",
      );
    } finally {
      interrupted.close();
    }
    serve(env);
    expect(await status()).toMatchObject({
      active: "remote",
      connected: true,
      migration: { state: "failed", target: "local" },
    });
    expect(await text(original)).toBe("first object");
    expect(await text(next)).toBe("second object");
    await request("storage/migrate", "POST", { target: "local" });
    expect(await awaitDone()).toMatchObject({
      active: "local",
      migration: { state: "complete", copied: 2 },
    });
    expect(objects.size).toBe(2);
    expect((await request("storage/usage")).objects).toBe(
      "first objectsecond object".length,
    );
    gateway.offline = true;
    await request("storage/remote", "DELETE");
    expect(await text(original)).toBe("first object");
    expect(await text(next)).toBe("second object");
    expect(await status()).toMatchObject({ active: "local", connected: false });
  } finally {
    await host.stop(true);
  }
}, 30000);

test("the directory identifies the owner without exposing a key or reserving a second repository", async () => {
  init();
  const url = String(current.server.url);
  const { key } = await request("keys", "POST", { label: "Studio" });
  const member = await directory(url, key);
  expect(member.owner).toBe(false);
  expect(member.emptyRoot).toBe(current.project.id);
  expect(JSON.stringify(member)).not.toContain(key);
  expect((await directory(url, owner)).owner).toBe(true);
  const versions = [
    "https://github.com/Studio/Game.git",
    "git@GitHub.com:studio/game",
    "ssh://git@github.com:22/studio/Game",
    "https://github.com:443/STUDIO/Game/",
  ];
  const results = await Promise.all(
    versions.map((repo, id) =>
      call("projects", "POST", { name: "Room " + id, repo }),
    ),
  );
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  const [created] = await Promise.all(
    results.filter((r) => r.ok).map((r) => r.json()),
  );
  expect((await directory(url + created.path, key)).projects).toHaveLength(2);
  const viaProject = await fetch(new URL(created.path + "/v1/projects", url), {
    method: "POST",
    headers: { Authorization: "Bearer " + key },
    body: JSON.stringify({ name: "Sneaky" }),
  });
  expect(viaProject.status).toBe(403);
  const malformed = [
    "https://localhost/a/../repo",
    "https://a/.git",
    "https://user:token@server/secret",
    "file:///tmp/project",
  ];
  for (const repo of malformed)
    expect(
      (await call("projects", "POST", { name: "Invalid", repo })).status,
    ).toBe(400);
  for (const name of ["Game", "game"])
    expect(
      (
        await call("projects", "POST", {
          name,
          repo: "https://studio.example/team/" + name,
        })
      ).status,
    ).toBe(name === "Game" ? 201 : 409);
  expect(
    (
      await call("projects", "POST", {
        name: "Lowercase",
        repo: "git@studio.example:team/game.git",
      })
    ).status,
  ).toBe(201);
});

test("lost invitation replies are recoverable only for the same project and claim while the member is active", async () => {
  init();
  const project = await request("projects", "POST", { name: "Dining room" });
  const second = await request("projects", "POST", { name: "Dining room 2" });
  const post = async (path: string, route: string, data: object) => {
    return fetch(new URL(path + "/v1/" + route, current.server.url), {
      method: "POST",
      headers: route === "invites" ? { authorization: "Bearer " + owner } : {},
      body: JSON.stringify(data),
    });
  };
  const invite = async () =>
    (await post(project.path, "invites", { label: "Studio" })).json();
  const claim = digest(new TextEncoder().encode(crypto.randomUUID()));
  const { code } = await invite();
  const denied = async (path: string, data: object) => {
    const r = await post(path, "join", data);
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({
      error: "Invitation unavailable. Ask the owner for a new link.",
    });
  };
  await denied(second.path, { code, claim });
  await denied(project.path, { code, claim: "bad" });
  const data = { code, claim };
  const both = await Promise.all([
    post(project.path, "join", data),
    post(project.path, "join", data),
  ]);
  expect(both.map((r) => r.status)).toEqual([200, 200]);
  const joined = await both[0].json();
  expect(await both[1].json()).toEqual(joined);
  expect(joined.project.id).toBe(project.id);
  expect(await request("keys")).toHaveLength(1);
  await denied(project.path, { code });
  await denied(project.path, { code, claim: "0".repeat(64) });
  await denied("", data);
  await denied(second.path, data);
  await denied(project.path, { code: "missing", claim });
  await servers.pop()!.close();
  serve();
  expect(await (await post(project.path, "join", data)).json()).toEqual(joined);
  const db = new Database(join(root, "shed.sqlite"));
  try {
    const receipts = JSON.stringify(
      db.query("SELECT * FROM join_receipts").all(),
    );
    for (const secret of [code, claim, joined.key])
      expect(receipts.includes(secret)).toBe(false);
    db.query("UPDATE project SET archived=1 WHERE id=?").run(project.id);
    expect((await post(project.path, "join", data)).status).toBe(503);
    await denied(project.path, { code, claim: "0".repeat(64) });
    db.query("UPDATE project SET archived=0 WHERE id=?").run(project.id);
    await request("keys/" + joined.id, "DELETE");
    await denied(project.path, data);
    const again = { code: (await invite()).code, claim };
    expect((await post(project.path, "join", again)).ok).toBe(true);
    db.exec("UPDATE join_receipts SET expires=0");
    await denied(project.path, again);
    const expired = await invite();
    db.exec("UPDATE invites SET expires=0");
    await denied(project.path, { code: expired.code, claim });
    expect(await request("keys")).toHaveLength(1);
    const race = await invite();
    const responses = await Promise.all(
      [claim, "1".repeat(64)].map((id) =>
        post(project.path, "join", { code: race.code, claim: id }),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await request("keys")).toHaveLength(2);
  } finally {
    db.close();
  }
});

test("a failed local sign-in save preserves the claim until the caller can save it", async () => {
  init();
  const { code } = await request("invites", "POST", { label: "Studio" });
  const url = current.server.url.origin;
  await expect(
    SyncClient.join(url, code, "Reviewer", async () => {
      throw Error("Disk full");
    }),
  ).rejects.toThrow("Disk full");
  const config = await SyncClient.join(url, code, "Reviewer");
  expect(config.projectId).toBe(current.project.id);
  expect((await request("session", "GET", undefined, config.key)).owner).toBe(
    false,
  );
  expect(await request("keys")).toHaveLength(1);
  await expect(SyncClient.join(url, code, "Reviewer")).rejects.toThrow(
    "expired",
  );
});

test("a scoped primary project link returns the canonical server address", async () => {
  init();
  const { code } = await request("invites", "POST", { label: "Studio" });
  const url = current.server.url.origin;
  const config = await SyncClient.join(
    url + "/p/" + current.project.id,
    code,
    "Reviewer",
  );
  expect(config.projectId).toBe(current.project.id);
  expect(config.url).toBe(url);
});

test("only owners create projects and members can join them", async () => {
  init();
  const { key } = await request("keys", "POST", { label: "Studio" });
  expect((await call("projects", "GET", undefined, "invalid")).status).toBe(
    401,
  );
  expect(
    (await call("projects", "POST", { name: "Kitchen" }, key)).status,
  ).toBe(403);
  const other = await request("projects", "POST", { name: "Kitchen" });
  expect((await call("projects", "POST", { name: "kitchen" })).status).toBe(
    409,
  );
  expect(
    (
      await call(
        "projects",
        "POST",
        { name: "No", repo: "https://password@host/repo" },
        owner,
      )
    ).status,
  ).toBe(400);
  expect(await request("projects", "GET", undefined, key)).toHaveLength(2);
  const second = "projects/" + other.id + "/";
  const invoke = async (path: string, method = "GET", input?: unknown) => {
    const res = await fetch(
      new URL(other.path + "/v1/" + path, current.server.url),
      {
        method,
        headers: { Authorization: "Bearer " + owner },
        body: JSON.stringify(input),
      },
    );
    expect(res.status).toBeLessThan(400);
    return res.json();
  };
  expect((await invoke("session")).project.id).toBe(other.id);
  await request(second + "events", "POST", event, key);
  await request(second + "presence", "POST", profile, key);
  expect((await request(scope + "events")).events).toHaveLength(0);
  expect((await request(scope + "events")).peers).toHaveLength(0);
  expect((await invoke(second + "events")).events).toHaveLength(1);
  expect(await invoke("runners")).toEqual([]);
  const { code } = await invoke("invites", "POST", { label: "New member" });
  const config = await SyncClient.join(
    String(current.server.url),
    code,
    "New member",
  );
  expect(config.url.endsWith(other.path)).toBe(true);
  expect(config.projectId).toBe(other.id);
  expect(await request("projects", "GET", undefined, config.key)).toHaveLength(
    2,
  );
  const bytes = new TextEncoder().encode("data");
  const id = digest(bytes);
  await request(second + "files/" + id, "PUT", bytes, key);
  expect((await call(scope + "files/" + id)).status).toBe(404);
  expect(await invoke("diagnostics", "POST")).toMatchObject({
    active: "local",
    count: 1,
  });
  await servers.pop()!.close();
  serve();
  expect((await invoke(second + "events")).events).toHaveLength(1);
  expect((await call(second + "files/" + id)).status).toBe(200);
  expect((await call(scope + "files/" + id)).status).toBe(404);
});

test("playtest links serve only their ordered build parts and can be revoked", async () => {
  init();
  const parts: string[] = [];
  for (const text of ["PK\x03\x04first", "second"]) {
    const b = new TextEncoder().encode(text);
    parts.push(digest(b));
    await request(scope + "parts/" + digest(b), "PUT", b);
  }
  const build = { parts, name: "Game.zip", revision: "main <script>", days: 1 };
  expect(
    (await call("playtests", "POST", { ...build, name: "../test.zip" })).status,
  ).toBe(400);
  expect((await call("playtests", "POST", { ...build, days: 0 })).status).toBe(
    400,
  );
  const link = await request("playtests", "POST", build);
  const url = new URL("v1/playtests/" + link.token, current.server.url);
  expect(await (await fetch(url)).text()).not.toContain("<script>");
  const res = await fetch(url + "/download");
  expect(res.headers.get("content-disposition")).toContain("Game.zip");
  expect(await res.text()).toBe("PK\x03\x04firstsecond");
  const active = await request("playtests");
  expect(active[0].downloads).toBe(1);
  expect(JSON.stringify(active)).not.toContain(link.token);
  await request("playtests/" + link.id, "DELETE");
  expect((await fetch(url + "/download")).status).toBe(404);
  const second = await request("playtests", "POST", build);
  const db = new Database(join(root, "shed.sqlite"));
  db.exec("UPDATE build_parts SET touched=0");
  await current.collect();
  expect((await request("storage")).count).toBe(2);
  const shared = new TextEncoder().encode("second");
  await request(scope + "files/" + digest(shared), "PUT", shared);
  db.exec("UPDATE playtests SET expires=0");
  db.close();
  await current.collect();
  expect((await request("storage")).count).toBe(1);
  expect((await call(scope + "files/" + digest(shared))).status).toBe(200);
  expect(
    (await fetch(new URL("v1/playtests/" + second.token, current.server.url)))
      .status,
  ).toBe(404);
});

test("pre-directory server keeps its identity, media, keys, events and invitations", async () => {
  const original = init().project;
  const member = await request("keys", "POST", { label: "Studio" });
  const invite = await request("invites", "POST", { label: "Guest" });
  const bytes = new TextEncoder().encode("legacy media");
  const file = scope + "files/" + digest(bytes);
  await request(file, "PUT", bytes);
  await request(scope + "events", "POST", event);
  await servers.pop()!.close();
  const db = new Database(join(root, "shed.sqlite"));
  db.exec(
    "DROP TABLE project_files; ALTER TABLE invites DROP COLUMN project_id; UPDATE project SET name='Existing project'",
  );
  db.close();
  serve();
  expect(
    (await request("session", "GET", undefined, member.key)).project,
  ).toEqual({ ...original, name: "Existing project" });
  expect((await request(scope + "events")).events[0].id).toBe(event.id);
  expect(await (await call(file)).text()).toBe("legacy media");
  const joined = await SyncClient.join(
    String(current.server.url),
    invite.code,
    "Guest",
  );
  expect(joined.projectId).toBe(original.id);
  expect(
    (await call("projects", "POST", { name: "Studio" }, joined.key)).status,
  ).toBe(403);
});

test("archive pauses the linked project, preserves its queue protocol and survives restart", async () => {
  init();
  const url = String(current.server.url);
  const { key } = await request("keys", "POST", { label: "Neighbor" });
  const created = await request("projects", "POST", {
    name: "Pantry",
    repo: "https://github.com/Test/Pantry.git",
  });
  const path = "projects/" + created.id + "/";
  const settings = path + "settings";
  const change = { previousName: "Pantry", previousArchived: false };
  const rename = { ...change, name: "Kitchen" };
  for (const payload of [rename, { ...change, archived: true }])
    expect((await call(settings, "POST", payload, key)).status).toBe(403);
  for (const name of ["", "\n", null, "x".repeat(97)])
    expect((await call(settings, "POST", { ...change, name })).status).toBe(
      400,
    );
  expect(
    (await call(settings, "POST", { ...change, name: "default" })).status,
  ).toBe(409);
  expect((await request(settings, "POST", rename)).name).toBe("Kitchen");
  expect(
    (await call(settings, "POST", { ...change, archived: true })).status,
  ).toBe(409);
  expect((await request(path + "events")).projectName).toBe("Kitchen");
  const headers = { authorization: "Bearer " + owner };
  const session = await fetch(new URL(created.path + "/v1/session", url), {
    headers,
  }).then((r) => r.json());
  expect(session.project.name).toBe("Kitchen");
  const { code } = await fetch(new URL(created.path + "/v1/invites", url), {
    method: "POST",
    headers,
    body: JSON.stringify({ label: "Visitor" }),
  }).then((r) => r.json());
  expect(code).toBeTruthy();
  const bytes = new TextEncoder().encode("saved file");
  const file = path + "files/" + digest(bytes);
  await request(file, "PUT", bytes, key);
  await request(path + "events", "POST", event, key);
  await request(path + "presence", "POST", profile, key);
  const before = await request(path + "events");
  const poll = call(
    path + "events?after=1&revision=" + before.revision + "&wait=2",
    "GET",
    undefined,
    key,
  );
  await Bun.sleep(25);
  const update = {
    previousName: "Kitchen",
    previousArchived: false,
    archived: true,
  };
  expect((await request(settings, "POST", update)).archived).toBe(true);
  expect((await poll).status).toBe(503);
  const restore = {
    previousName: "Kitchen",
    previousArchived: true,
    archived: false,
  };
  expect((await call(settings, "POST", restore, key)).status).toBe(403);
  expect((await directory(url, key)).archived).toBeUndefined();
  expect((await directory(url, owner)).archived).toEqual([
    { ...created, name: "Kitchen" },
  ]);
  expect((await request("projects")).map((p: { id: string }) => p.id)).toEqual([
    current.project.id,
  ]);
  expect(
    (
      await call("projects", "POST", {
        name: "Other",
        repo: "git@github.com:test/pantry",
      })
    ).status,
  ).toBe(409);
  expect((await call("join", "POST", { code })).status).toBe(503);
  for (const path of ["session", "runners"]) {
    const paused = await fetch(new URL(created.path + "/v1/" + path, url), {
      headers,
    });
    expect(paused.status).toBe(503);
    expect((await paused.json()).error).toContain("archived");
  }
  for (const token of [key, owner]) {
    expect(
      (await call(path + "events", "POST", { ...event, id: "second" }, token))
        .status,
    ).toBe(503);
    expect((await call(path + "presence", "POST", profile, token)).status).toBe(
      503,
    );
    expect((await call(file, "PUT", bytes, token)).status).toBe(503);
    expect((await call(file, "GET", undefined, token)).status).toBe(503);
  }
  await request(scope + "events", "POST", event, key);
  await servers.pop()!.close();
  serve();
  expect((await call(path + "events")).status).toBe(503);
  expect((await request(settings, "POST", restore)).id).toBe(created.id);
  expect((await request("join", "POST", { code })).project.id).toBe(created.id);
  expect((await request(path + "events")).events).toEqual(before.events);
  expect((await request(path + "events")).peers).toHaveLength(0);
  expect(await (await call(file)).text()).toBe("saved file");
  expect(
    (await request(path + "events", "POST", { ...event, id: "second" }, key))
      .seq,
  ).toBe(2);
});

test("archiving the primary project keeps server administration usable", async () => {
  init();
  const { id, name } = current.project;
  const settings = scope + "settings";
  await request(settings, "POST", {
    previousName: name,
    previousArchived: false,
    archived: true,
  });
  expect((await call("session")).status).toBe(503);
  const result = await request("projects?view=directory");
  expect(result.projects).toEqual([]);
  expect(result.archived[0].id).toBe(id);
  await request("projects", "POST", { name: "New" });
  await request(settings, "POST", {
    previousName: name,
    previousArchived: true,
    archived: false,
  });
  expect((await request("session")).project.id).toBe(id);
});

test("older duplicate repositories retain all project IDs during migration", async () => {
  init();
  const old = await request("projects", "POST", {
    name: "Studio",
    repo: "https://github.com/Team/Example",
  });
  await servers.pop()!.close();
  const db = new Database(join(root, "shed.sqlite"));
  db.exec(
    "DROP INDEX unique_repository; ALTER TABLE project DROP COLUMN repo_identity; ALTER TABLE project DROP COLUMN archived",
  );
  db.query("INSERT INTO project VALUES(?,?,?)").run(
    crypto.randomUUID(),
    "Legacy",
    "git@github.com:team/example.git",
  );
  db.close();
  serve();
  const rows = await request("projects");
  expect(rows).toHaveLength(3);
  expect(rows[1]).toEqual(old);
  expect(
    (
      await call("projects", "POST", {
        name: "Duplicate",
        repo: "git@github.com:team/example",
      })
    ).status,
  ).toBe(409);
});

test("restart rejects expired runner updates before and after a client checks the job", async () => {
  init();
  const id = crypto.randomUUID();
  const config = { url: current.server.url.origin, key: owner };
  const { code } = await runnerCall(config, "pair", { scope: "actions" });
  const device = await runnerCall({ ...config, key: "" }, "redeem", {
    code,
    limit: "actions",
    name: "Studio",
    platform: "linux",
    actions: ["Check"],
  });
  const runner = (action: string, data: object) =>
    runnerCall(
      { url: current.server.url.origin, key: device.key },
      action,
      data,
    );
  await runnerCall(config, "approve", { id: device.id });
  await runner("next", {});
  await submitRunner(config, {
    id,
    device: device.id,
    head: "0".repeat(40),
    tree: "1".repeat(40),
    patch: "",
    kind: "action",
    action: "Check",
  });
  await runner("next", {});
  expect(
    (await runner("ack", { id, claim: crypto.randomUUID() })).accepted,
  ).toBe(true);
  await servers.pop()!.close();
  const db = new Database(join(root, "shed.sqlite"));
  try {
    db.query("UPDATE runner_jobs SET updated=? WHERE id=?").run(
      Date.now() - 62000,
      id,
    );
  } finally {
    db.close();
  }
  serve();
  expect(
    (await runner("progress", { id, batch: crypto.randomUUID(), events: [] }))
      .cancel,
  ).toBe(true);
  const member = await request("keys", "POST", { label: "Neighbor" });
  const summary = { id, summary: true };
  for (const action of ["cancel", "status"]) {
    expect(
      (await call("runners/" + action, "POST", summary, member.key)).status,
    ).toBe(404);
    expect(await request("runners/" + action, "POST", summary)).toEqual({
      state: "failed",
      expired: true,
    });
  }
  expect((await request("runners/status", "POST", { id })).result.expired).toBe(
    true,
  );
  expect(
    (await runner("finish", { id, result: { text: "Too late" } })).cancel,
  ).toBe(true);
});
test("archive refuses old queued and running jobs until explicitly settled", async () => {
  init();
  const data = {
    previousName: "Default",
    previousArchived: false,
    archived: true,
  };
  const db = new Database(join(root, "shed.sqlite"));
  try {
    await request("session");
    db.query(
      "INSERT INTO runner_jobs(id,device,sender,state,payload,updated) VALUES('job','runner','owner','queued','{}',?)",
    ).run(Date.now() - 120000);
    expect((await call(scope + "settings", "POST", data)).status).toBe(409);
    db.exec("UPDATE runner_jobs SET state='running'");
    expect((await call(scope + "settings", "POST", data)).status).toBe(409);
    db.exec("UPDATE runner_jobs SET state='cancelled'");
    expect((await call(scope + "settings", "POST", data)).status).toBe(200);
  } finally {
    db.close();
  }
});
test("archive blocks public and member downloads and permits owner-only link revocation", async () => {
  init();
  const { key } = await request("keys", "POST", { label: "Neighbor" });
  const project = await request("projects", "POST", { name: "Studio" });
  const base = new URL(project.path + "/v1/", current.server.url);
  const admin = (
    path: string,
    method = "GET",
    input?: unknown,
    token = owner,
  ) =>
    fetch(new URL(path, base), {
      method,
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify(input),
    });
  const invite = await (
    await admin("invites", "POST", { label: "Friend" })
  ).json();
  const bytes = new TextEncoder().encode("PK\x03\x04demo");
  const part = digest(bytes);
  const prefix = "projects/" + project.id + "/";
  await request(prefix + "parts/" + part, "PUT", bytes);
  const build = { parts: [part], name: "Game.zip", revision: "test", days: 1 };
  const keep = await (await admin("playtests", "POST", build)).json();
  const revoke = await (await admin("playtests", "POST", build)).json();
  const access = (token: string) =>
    fetch(new URL("playtests/" + token + "/download", base));
  expect(await (await access(keep.token)).text()).toBe("PK\x03\x04demo");
  const toggle = (archived: boolean) =>
    request(prefix + "settings", "POST", {
      previousName: "Studio",
      previousArchived: !archived,
      archived,
    });
  await toggle(true);
  expect((await access(keep.token)).status).toBe(503);
  expect((await call("playtests/" + keep.token + "/download")).status).toBe(
    404,
  );
  const invites = await (await admin("invites")).json();
  expect(invites[0].label).toBe("Friend");
  expect(JSON.stringify(invites)).not.toContain(invite.code);
  expect(await (await admin("playtests")).json()).toHaveLength(2);
  for (const path of ["invites/" + invites[0].id, "playtests/" + revoke.id]) {
    expect((await admin(path, "DELETE", undefined, key)).ok).toBe(false);
    expect((await call(path, "DELETE")).status).toBe(404);
    expect((await admin(path, "DELETE")).ok).toBe(true);
  }
  await toggle(false);
  expect((await access(revoke.token)).status).toBe(404);
  expect((await access(keep.token)).status).toBe(200);
  expect((await call("join", "POST", { code: invite.code })).status).toBe(403);
});
test("invalid directory replies fail safely including older servers", async () => {
  let reply: unknown;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      return Response.json(req.url.endsWith("/version") ? VERSION : reply, {
        headers: serverHeaders,
      });
    },
  });
  try {
    for (reply of [
      [null],
      { owner: true, projects: [], archived: {} },
      {
        owner: true,
        projects: [],
        archived: [{ id: "1", name: "", repo: "", path: "" }],
      },
      {
        owner: true,
        projects: [{ id: "1", name: "Room", repo: null, path: "" }],
      },
    ]) {
      await expect(directory(server.url.origin, owner)).rejects.toThrow(
        "Invalid project directory",
      );
    }
  } finally {
    await server.stop(true);
  }
});
test("an interrupted upload blocks archive only until timeout", async () => {
  init({}, 250);
  const data = {
    previousName: "Default",
    previousArchived: false,
    archived: true,
  };
  const path = scope + "files/" + digest(new Uint8Array([0]));
  const stalled = current.server.fetch(
    new Request(new URL("v1/" + path, current.server.url), {
      method: "PUT",
      headers: { authorization: "Bearer " + owner },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([0]));
        },
      }),
    }),
  );
  await Bun.sleep(20);
  expect((await call(scope + "settings", "POST", data)).status).toBe(409);
  expect((await stalled).status).toBe(408);
  expect((await call(scope + "settings", "POST", data)).status).toBe(200);
});
