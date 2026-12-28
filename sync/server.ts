import { Database } from "bun:sqlite";
import {
  VERSION,
  APP_VERSION,
  PROTOCOL,
  compatible,
  serverHeaders,
  validRelease,
  incompatibility,
} from "./version";
import { RunnerRoutes } from "./runners";
import { createStorage } from "./storage";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  MAX_EVENT,
  MAX_FILE,
  PRESENCE_TTL,
  isFileId,
  isId,
  isText,
  validEvent,
  validPresence,
  type Presence,
  type Project,
  type WriteEvent,
} from "./protocol";

type Env = Record<string, string | undefined>;
type Member = { id: string; label: string; owner: number };
const hash = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const issue = () => "shed_" + randomBytes(32).toString("base64url");
const defaults = [
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
  ...["127.0.0.1", "localhost"].flatMap((host) =>
    [1420, 4317, 5173].map((port) => "http://" + host + ":" + port),
  ),
];
const base = "/v1/";
class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function body(req: Request, limit = MAX_EVENT) {
  const reader = req.body?.getReader();
  if (!reader) throw new Failure(400, "Expected a JSON body.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      throw new Failure(413, "Request too large.");
    }
    chunks.push(part.value);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString());
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed;
  } catch {}
  throw new Failure(400, "Expected a JSON object.");
}

export function startSync(env: Env) {
  const root = resolve(env.SHED_DATA || ".shed-sync");
  if (env.SHED_OWNER_KEY && !/^[\x21-\x7e]{24,256}$/.test(env.SHED_OWNER_KEY))
    throw Error(
      "SHED_OWNER_KEY must have 24 to 256 printable ASCII characters without spaces.",
    );
  mkdirSync(root, { recursive: true });
  const origins = env.SHED_ORIGINS?.split(",").map((s) => s.trim()) || defaults;
  Database.MAX_QUERY_CACHE_SIZE = Math.max(Database.MAX_QUERY_CACHE_SIZE, 128);
  const db = new Database(join(root, "shed.sqlite"), {
    create: true,
    strict: true,
  });
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, name TEXT NOT NULL, repo TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS keys (id TEXT PRIMARY KEY, label TEXT NOT NULL, digest TEXT UNIQUE NOT NULL, owner INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS invites (digest TEXT PRIMARY KEY, label TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, raw TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, size INTEGER NOT NULL);
  `);
  const keyInsert = db.query(
    "INSERT INTO keys(id,label,digest,owner) VALUES(?,?,?,0)",
  );
  const keyLookup = db.query<Member, [string]>(
    "SELECT id,label,owner FROM keys WHERE digest=?",
  );
  const owner = db.query("SELECT id FROM keys WHERE owner=1").get();
  if (!owner || env.SHED_OWNER_KEY) {
    const token = env.SHED_OWNER_KEY || issue();
    db.query(
      "INSERT INTO keys VALUES('owner','Owner',?,1) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest",
    ).run(hash(token));
    if (!env.SHED_OWNER_KEY)
      console.log("Save this first-boot owner key privately: " + token);
  }
  const grant = (label: string, key = issue()) => {
    const id = randomUUID();
    if (keyLookup.get(hash(key))) throw new Failure(409, "Key already exists.");
    keyInsert.run(id, label, hash(key));
    return { id, key };
  };
  const redeem = db.transaction((digest: string) => {
    const invite = db
      .query<{ label: string }, [string, number]>(
        "SELECT label FROM invites WHERE digest=? AND expires>?",
      )
      .get(digest, Date.now());
    if (!invite) throw new Failure(403, "Invitation is invalid or expired.");
    db.query("DELETE FROM invites WHERE digest=?").run(digest);
    return grant(invite.label);
  });
  const readProject = db.query<Project, []>(
    "SELECT id,name,repo FROM project LIMIT 1",
  );
  if (!readProject.get())
    db.query("INSERT INTO project VALUES(?,?,?)").run(
      randomUUID(),
      env.SHED_PROJECT || "Shared project",
      env.SHED_REPO || "",
    );
  const project = readProject.get()!;
  const files = createStorage(db, root, project.id, env);
  const runners = new RunnerRoutes(db);
  const addEvent = db.query("INSERT INTO events(id,created,raw) VALUES(?,?,?)");
  const findEvent = db.query<{ seq: number; raw: string }, [string]>(
    "SELECT seq,raw FROM events WHERE id=?",
  );
  const readEvents = db.query<
    { seq: number; created: number; raw: string },
    [number]
  >("SELECT seq,created,raw FROM events WHERE seq>? ORDER BY seq LIMIT 1");
  const findFile = db.query<{ size: number }, [string]>(
    "SELECT size FROM files WHERE id=?",
  );
  const addFile = db.query("INSERT OR IGNORE INTO files VALUES(?,?)");
  const waiters = new Set<() => void>();
  const peers = new Map<string, { keyId: string; value: Presence }>();
  let revision: string = randomUUID();
  let uploading = 0;
  function notify(changePresence = false) {
    if (changePresence) revision = randomUUID();
    for (const done of waiters) done();
  }
  function wait(signal: AbortSignal, ms: number) {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      waiters.add(done);
      signal.addEventListener("abort", done, { once: true });
      if (signal.aborted) done();
    });
  }
  function prune() {
    const cutoff = Date.now() - PRESENCE_TTL;
    const before = peers.size;
    for (const [id, p] of peers) if (p.value.seen < cutoff) peers.delete(id);
    if (before !== peers.size) notify(true);
  }
  const cleanup = setInterval(prune, 5000);
  const server = Bun.serve({
    hostname: env.SHED_HOST || "127.0.0.1",
    port: Number(env.SHED_PORT || 4320),
    maxRequestBodySize: MAX_FILE,
    idleTimeout: 45,
    async fetch(req) {
      const origin = req.headers.get("origin");
      const headers: Record<string, string> = {
        ...serverHeaders,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        Vary: "Origin",
        "Access-Control-Allow-Headers":
          "Authorization, Content-Type, X-Shed-Version, X-Shed-Protocol",
        "Access-Control-Expose-Headers": Object.keys(serverHeaders).join(", "),
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      };
      const out = (data: unknown, status = 200) =>
        Response.json(data, { headers, status });
      const error = (message: string, status = 400) =>
        out({ error: message }, status);
      if (origin && !origins.includes(origin))
        return error("Unregistered origin.", 403);
      if (origin) headers["Access-Control-Allow-Origin"] = origin;
      const method = req.method;
      if (method === "OPTIONS")
        return new Response(null, { status: 204, headers });
      const url = new URL(req.url);
      if (!url.pathname.startsWith(base))
        return error("Unknown endpoint.", 404);
      const path = url.pathname.slice(base.length);
      if (method === "GET" && path === "version") return out(VERSION);
      const offered = req.headers.get("X-Shed-Protocol");
      const clientVersion = req.headers.get("X-Shed-Version");
      const runner =
        path.startsWith("runners/") &&
        ["redeem", "next", "ack", "progress", "finish"].includes(path.slice(8));
      if (runner && (!offered || !validRelease(clientVersion)))
        return error("Update this runner to a versioned release of Shed.", 426);
      if (offered !== null && !/^[1-9][0-9]{0,4}$/.test(offered))
        return error("Invalid protocol version.", 426);
      const protocol = Number(offered ?? 1);
      if (!compatible(VERSION, protocol))
        return error(incompatibility(VERSION, protocol), 426);
      try {
        if (method === "POST" && path === "join") {
          const { code } = await body(req, 4096);
          if (!isText(code, 128)) return error("Enter an invitation code.");
          return out({ ...redeem.immediate(hash(code)), project });
        }
        const token = req.headers.get("authorization") || "";
        const digest = hash(token.slice(7));
        const authorized = () => {
          const key = token.startsWith("Bearer ")
            ? keyLookup.get(digest)
            : null;
          if (!key) throw new Failure(401, "Invalid or revoked key.");
          return key;
        };
        if (path === "runners" || path.startsWith("runners/"))
          return await runners.handle({
            path,
            req,
            authorized,
            body,
            out,
            error,
            project,
          });
        const key = authorized();
        if (path === "storage" || path.startsWith("storage/")) {
          if (method === "GET" && path === "storage")
            return out(files.status());
          if (!key.owner) return error("Owner access required.", 403);
          if (method === "POST" && path === "storage/cancel") {
            files.cancel();
            return out(files.status());
          }
          const input = method === "DELETE" ? {} : await body(req, 4096);
          authorized();
          if (uploading || files.busy)
            return error(
              "Wait for active uploads or storage operations to finish.",
              409,
            );
          if (method === "PUT" && path === "storage/remote") {
            if (!(await files.configure(input, authorized)))
              return error(
                "Cannot verify this bucket. Check the endpoint, region and read/write permissions. Migrate to local storage before changing buckets.",
                422,
              );
            return out(files.status());
          }
          if (method === "DELETE" && path === "storage/remote") {
            if (!files.forget())
              return error(
                "Migrate to local storage and remove any server-side bucket settings first.",
                409,
              );
            return out(files.status());
          }
          if (method === "POST" && path === "storage/migrate") {
            if (!files.move(input.target))
              return error("Choose a different configured destination.", 409);
            return out(files.status(), 202);
          }
          return error("Unknown endpoint.", 404);
        }
        const sender = { keyId: key.id, label: key.label };
        if (method === "GET" && path === "session")
          return out({
            version: VERSION,
            project,
            owner: !!key.owner,
            storage: files.name,
            ...sender,
          });
        if (path === "keys" || path.startsWith("keys/") || path === "invites") {
          if (!key.owner) return error("Owner access required.", 403);
          if (method === "GET" && path === "keys")
            return out(
              db
                .query("SELECT id,label FROM keys WHERE owner=0 ORDER BY label")
                .all(),
            );
          if (method === "DELETE" && path.startsWith("keys/")) {
            const id = path.slice(5);
            if (
              !db.query("DELETE FROM keys WHERE owner=0 AND id=?").run(id)
                .changes
            )
              return error("Unknown member.", 404);
            for (const [device, p] of peers)
              if (p.keyId === id) peers.delete(device);
            notify(true);
            return out({ removed: true });
          }
          if (method === "POST" && (path === "keys" || path === "invites")) {
            const { label, key: custom } = await body(req, 4096);
            if (!isText(label, 64)) return error("Choose a key label.");
            if (path === "keys") {
              if (
                custom !== undefined &&
                (typeof custom !== "string" ||
                  !/^[\x21-\x7e]{24,256}$/.test(custom))
              )
                return error("Invalid custom key.");
              return out(grant(label.trim(), custom), 201);
            }
            const code = randomBytes(20).toString("base64url"),
              expires = Date.now() + 86400000;
            db.query("DELETE FROM invites WHERE expires<=?").run(Date.now());
            db.query("INSERT INTO invites VALUES(?,?,?)").run(
              hash(code),
              label.trim(),
              expires,
            );
            return out({ code, expires }, 201);
          }
        }
        if (!path.startsWith("projects/" + project.id + "/"))
          return error("Unknown project.", 404);
        const resource = path.slice(("projects/" + project.id + "/").length);
        if (method === "POST" && resource === "events") {
          const event: WriteEvent = await body(req);
          authorized();
          if (!validEvent(event)) return error("Invalid event.");
          if (event.kind === "message" || event.kind === "entry") {
            for (const file of event.payload.files) {
              if (file.hash && !findFile.get(file.hash))
                return error("Upload the referenced file first.", 409);
            }
          }
          const raw = JSON.stringify({ ...event, ...sender });
          const prior = findEvent.get(event.id);
          if (prior) {
            if (prior.raw !== raw)
              return error(
                "An event with that ID has different contents.",
                409,
              );
            return out({ seq: prior.seq });
          }
          const seq = Number(
            addEvent.run(event.id, Date.now(), raw).lastInsertRowid,
          );
          notify();
          return out({ seq }, 201);
        }
        if (method === "GET" && resource === "events") {
          const after = Number(url.searchParams.get("after") || 0);
          const seconds = Number(url.searchParams.get("wait") || 0);
          const cursor = url.searchParams.get("revision");
          if (
            !Number.isSafeInteger(after) ||
            after < 0 ||
            !Number.isInteger(seconds) ||
            seconds < 0 ||
            seconds > 25
          )
            return error("Invalid event cursor or wait.");
          if (
            seconds &&
            cursor === revision &&
            !db.query("SELECT 1 FROM events WHERE seq>? LIMIT 1").get(after)
          ) {
            await wait(req.signal, seconds * 1000);
            authorized();
          }
          const events = [];
          let more = false,
            bytes = 0;
          let position = after;
          while (true) {
            const row = readEvents.get(position);
            if (!row) break;
            position = row.seq;
            if (events.length === 100 || bytes >= MAX_EVENT) {
              more = true;
              break;
            }
            bytes += row.raw.length;
            events.push({
              ...JSON.parse(row.raw),
              seq: row.seq,
              created: row.created,
            });
          }
          return out({
            events,
            more,
            revision,
            peers:
              cursor === revision
                ? undefined
                : Array.from(peers.values(), (p) => p.value),
          });
        }
        if (method === "POST" && resource === "presence") {
          const data = await body(req, 32768);
          authorized();
          if (!validPresence(data)) return error("Invalid presence.");
          const scoped = key.id + "/" + data.deviceId;
          if (peers.size >= 100 && !peers.has(scoped))
            return error("Too many active devices.", 429);
          peers.set(scoped, {
            keyId: key.id,
            value: { ...data, ...sender, seen: Date.now() },
          });
          notify(true);
          return out({ ok: true });
        }
        if (method === "DELETE" && resource.startsWith("presence/")) {
          const id = resource.slice(9);
          if (isId(id) && peers.delete(key.id + "/" + id)) {
            notify(true);
          }
          return out({ ok: true });
        }
        if (resource.startsWith("files/") && isFileId(resource.slice(6))) {
          const id = resource.slice(6);
          const found = findFile.get(id);
          if (method === "GET") {
            if (!found) return error("Unknown file.", 404);
            const file = files.read(id);
            return new Response(file.stream(), {
              headers: {
                ...headers,
                "Content-Type": "application/octet-stream",
                "Content-Length": String(found.size),
                "Content-Disposition": "attachment",
              },
            });
          }
          if (method === "PUT") {
            if (found) return out({ id, size: found.size });
            if (uploading >= 4 || files.busy)
              return error("Storage is busy. Retry shortly.", 429);
            uploading++;
            try {
              const bytes = new Uint8Array(await req.arrayBuffer());
              authorized();
              if (bytes.byteLength > MAX_FILE)
                return error("File too large.", 413);
              if (hash(bytes) !== id)
                return error("File checksum mismatch.", 422);
              await files.write(id, bytes);
              authorized();
              addFile.run(id, bytes.byteLength);
              return out({ id, size: bytes.byteLength }, 201);
            } finally {
              uploading--;
            }
          }
        }
        return error("Unknown endpoint.", 404);
      } catch (e) {
        if (e instanceof Failure) return error(e.message, e.status);
        return error("Sync storage unavailable.", 503);
      }
    },
  });
  return {
    server,
    project,
    async close() {
      clearInterval(cleanup);
      notify();
      await server.stop(true);
      await files.close();
      db.clearQueryCache();
      db.close();
    },
  };
}

if (import.meta.main) {
  if (process.argv.slice(2).includes("--version")) {
    console.log("Shed sync " + APP_VERSION + " / protocol " + PROTOCOL);
    process.exit(0);
  }
  const { server, project } = startSync(process.env);
  console.log("Shed sync: " + project.name + " at " + server.url);
}
