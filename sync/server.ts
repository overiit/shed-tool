import { welcome } from "./welcome";
import { remotePattern, repositoryId } from "./repository";
import { Database } from "bun:sqlite";
import { backupCommand, lockData } from "./backup";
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
import { playtests, buildStore } from "./playtests";
import { createStorage } from "./storage";
import { storageReport } from "./storage-usage";
import { hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { hash, setupOwner, stageOwner } from "./owner";
import {
  mkdirSync,
  lstatSync,
  readFileSync,
  chmodSync,
  linkSync,
  unlinkSync,
  existsSync,
} from "node:fs";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import {
  MAX_EVENT,
  MAX_FILE,
  PRESENCE_TTL,
  isFileId,
  isId,
  isText,
  validEvent,
  contentKind,
  MAX_BUNDLE,
  validPresence,
  presencePath,
  type Presence,
  type Project,
  type WriteEvent,
} from "./protocol";

type Env = Record<string, string | undefined>;
type Member = { id: string; label: string; owner: number };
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

async function bytesFrom(req: Request, limit: number, timeout: number) {
  const reader = req.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    void reader.cancel().catch(() => {});
  }, timeout);
  try {
    while (true) {
      const part = await reader.read();
      if (expired)
        throw new Failure(408, "Transfer timed out. Retry the upload.");
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new Failure(413, "Request too large.");
      }
      chunks.push(part.value);
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
  }
}
async function body(req: Request, limit = MAX_EVENT) {
  const payload = await bytesFrom(req, limit, 30000);
  try {
    const parsed = JSON.parse(payload.toString());
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed;
  } catch {}
  throw new Failure(400, "Expected a JSON object.");
}

export function startSync(
  env: Env,
  uploadTimeout = 180000,
  sessionHash?: string,
) {
  const root = resolve(env.SHED_DATA || ".shed-sync");
  if (env.SHED_OWNER_KEY && !/^[\x21-\x7e]{24,256}$/.test(env.SHED_OWNER_KEY))
    throw Error(
      "SHED_OWNER_KEY must have 24 to 256 printable ASCII characters without spaces.",
    );
  const release = lockData(root);
  try {
    return serve(env, root, release, uploadTimeout, sessionHash);
  } catch (e) {
    release();
    throw e;
  }
}
function serve(
  env: Env,
  root: string,
  release: () => void,
  uploadTimeout: number,
  sessionHash?: string,
) {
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
    CREATE TABLE IF NOT EXISTS join_receipts (digest TEXT PRIMARY KEY, salt TEXT NOT NULL, key_id TEXT NOT NULL, project_id TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, raw TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, size INTEGER NOT NULL);
  `);
  const keyInsert = db.query(
    "INSERT INTO keys(id,label,digest,owner) VALUES(?,?,?,0)",
  );
  const keyLookup = db.query<Member, [string]>(
    "SELECT id,label,owner FROM keys WHERE digest=?",
  );
  if (
    sessionHash &&
    db.query("SELECT id FROM keys WHERE owner=1").get() &&
    !keyLookup.get(hash(env.SHED_OWNER_KEY || ""))?.owner
  ) {
    db.close();
    throw new HostFailure("credential");
  }
  let generatedOwner;
  try {
    generatedOwner = setupOwner(db, root, env.SHED_OWNER_KEY);
  } catch (e) {
    db.close();
    throw e;
  }
  const grant = (label: string, key = issue()) => {
    const id = randomUUID();
    if (keyLookup.get(hash(key))) throw new Failure(409, "Key already exists.");
    keyInsert.run(id, label, hash(key));
    return { id, key };
  };
  db.transaction(() => {
    const columns = db.query("PRAGMA table_info(project)").all() as {
      name: string;
    }[];
    if (!columns.some((c) => c.name === "archived"))
      db.exec(
        "ALTER TABLE project ADD COLUMN archived INTEGER NOT NULL DEFAULT 0",
      );
    if (!columns.some((c) => c.name === "repo_identity"))
      db.exec("ALTER TABLE project ADD COLUMN repo_identity TEXT");
    db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS unique_repository ON project(repo_identity) WHERE repo_identity IS NOT NULL",
    );
    const rows = db
      .query<Project, []>(
        "SELECT id,name,repo FROM project WHERE repo<>'' ORDER BY rowid",
      )
      .all();
    db.exec(
      "UPDATE project SET repo_identity=NULL WHERE repo_identity IS NOT NULL",
    );
    const index = db.query(
      "UPDATE OR IGNORE project SET repo_identity=? WHERE id=?",
    );
    for (const row of rows) index.run(repositoryId(row.repo) || null, row.id);
  }).immediate();
  const readProject = db.query<Project, []>(
    "SELECT id,name,repo FROM project ORDER BY rowid LIMIT 1",
  );
  if (!readProject.get())
    db.query("INSERT INTO project(id,name,repo) VALUES(?,?,?)").run(
      randomUUID(),
      "Default",
      "",
    );
  const project = readProject.get()!;
  const serverId = project.id;
  const files = createStorage(db, root, project.id, env);

  const registry = db;
  const copyTable =
    "CREATE TABLE IF NOT EXISTS project_copy(slot INTEGER PRIMARY KEY CHECK(slot=1),sha TEXT NOT NULL,branch TEXT NOT NULL,head TEXT NOT NULL,published INTEGER NOT NULL,data BLOB NOT NULL)";
  registry.exec(copyTable);
  const byId = db.query<Project, [string]>(
    "SELECT id,name,repo FROM project WHERE id=?",
  );
  const directory = db.query<Project, []>(
    "SELECT id,name,repo FROM project ORDER BY rowid",
  );
  const archived = db.query("SELECT 1 FROM project WHERE id=? AND archived=1");
  const paused =
    "Project archived. Ask the owner to restore it in Server projects. Queued changes will sync after restore.";
  const checkedName = (value: unknown, except?: string) => {
    if (!isText(value, 96) || !value.trim() || /[\x00-\x1f]/.test(value))
      throw new Failure(400, "Choose a project name.");
    const name = value.trim();
    if (
      directory
        .all()
        .some(
          (p) => p.id !== except && p.name.toLowerCase() === name.toLowerCase(),
        )
    )
      throw new Failure(409, "That project name is already in use.");
    return name;
  };
  const createProject = registry.transaction((name: string, repo: string) => {
    const identity = repositoryId(repo);
    const match =
      identity &&
      registry
        .query<{ archived: number }, [string]>(
          "SELECT archived FROM project WHERE repo_identity=?",
        )
        .get(identity);
    if (match)
      throw new Failure(
        409,
        match.archived
          ? "This repository is archived. Restore it in Server projects."
          : "This repository is already shared. Refresh projects and link the existing one.",
      );
    const created = { id: randomUUID(), name: checkedName(name), repo };
    registry
      .query("INSERT INTO project(id,name,repo,repo_identity) VALUES(?,?,?,?)")
      .run(created.id, created.name, repo, identity || null);
    return created;
  });
  const location = (p: Project) => (p.id === project.id ? "" : "/p/" + p.id);
  const unavailable = "Invitation unavailable. Ask the owner for a new link.";
  const redeem = db.transaction(
    (code: string, scope: string, claim?: string) => {
      const now = Date.now();
      const digest = hash(code);
      const receipt = claim && hash(JSON.stringify([scope, digest, claim]));
      const prior = receipt
        ? db
            .query<
              { salt: string; key_id: string; project_id: string },
              [string, number]
            >(
              "SELECT salt,key_id,project_id FROM join_receipts WHERE digest=? AND expires>?",
            )
            .get(receipt, now)
        : null;
      const invite = prior
        ? null
        : db
            .query<
              { label: string; project_id: string | null },
              [string, number]
            >(
              "SELECT label,project_id FROM invites WHERE digest=? AND expires>?",
            )
            .get(digest, now);
      if (!prior && !invite) throw new Failure(403, unavailable);
      const joined = byId.get(
        prior?.project_id ?? invite?.project_id ?? project.id,
      );
      if (!joined || (scope && scope !== joined.id))
        throw new Failure(403, unavailable);
      const salt = prior?.salt ?? randomBytes(32).toString("hex");
      const key = claim
        ? "shed_" +
          Buffer.from(
            hkdfSync("sha256", claim, salt, "shed.join.v1", 32),
          ).toString("base64url")
        : issue();
      if (prior && keyLookup.get(hash(key))?.id !== prior.key_id)
        throw new Failure(403, unavailable);
      if (archived.get(joined.id)) throw new Failure(503, paused);
      const target = { project: joined, path: location(joined) };
      if (prior) return { ...target, key, id: prior.key_id };
      const member = grant(invite!.label, key);
      db.query("DELETE FROM invites WHERE digest=?").run(digest);
      if (receipt)
        db.query("INSERT INTO join_receipts VALUES(?,?,?,?,?)").run(
          receipt,
          salt,
          member.id,
          joined.id,
          now + 600000,
        );
      return { ...target, ...member };
    },
  );
  const entry = (p: Project) => ({ ...p, path: location(p) });
  if (
    !db
      .query("PRAGMA table_info(invites)")
      .all()
      .some((c: any) => c.name === "project_id")
  )
    db.exec("ALTER TABLE invites ADD COLUMN project_id TEXT");
  const indexFile = db.query("INSERT OR IGNORE INTO files VALUES(?,?)");
  if (
    !db.query("SELECT name FROM sqlite_master WHERE name='project_files'").get()
  )
    db.transaction(() => {
      db.exec(
        "CREATE TABLE project_files(project_id TEXT,id TEXT,PRIMARY KEY(project_id,id))",
      );
      db.query("INSERT INTO project_files SELECT ?,id FROM files").run(
        project.id,
      );
    })();
  let uploading = 0,
    checking = 0;
  const store = buildStore(registry, files);
  const usage = storageReport(registry, root);
  let sweeping: Promise<void> | undefined;
  function collect() {
    if (!sweeping && !uploading && !checking && !files.busy)
      sweeping = store
        .sweep(() => !uploading && !checking)
        .catch(() =>
          console.warn(
            "Playtest cleanup will retry. Check storage permissions.",
          ),
        )
        .finally(() => {
          sweeping = undefined;
        });
    return sweeping;
  }
  const collector = setInterval(collect, 60000);
  const scopes = new Map<string, ReturnType<typeof openProject>>();
  function projectOperation(path: string, id: string) {
    return (
      path !== "projects/" + id + "/settings" &&
      (path === "session" ||
        path === "invites" ||
        path.startsWith("invites/") ||
        path.startsWith("projects/") ||
        path.startsWith("runners") ||
        path.startsWith("playtests"))
    );
  }
  function openProject(project: Project) {
    const db = location(project)
      ? new Database(join(root, project.id + ".sqlite"), {
          create: true,
          strict: true,
        })
      : registry;
    if (db !== registry) {
      db.exec(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,created INTEGER NOT NULL,raw TEXT NOT NULL)",
      );
      db.query("ATTACH DATABASE ? AS directory").run(join(root, "shed.sqlite"));
    }
    const runners = new RunnerRoutes(db);
    if (db !== registry) db.exec(copyTable);
    const copyInfo = db.query<{ sha: string }, []>(
      "SELECT sha,branch,head,published,length(data) AS size FROM project_copy WHERE slot=1",
    );
    const addEvent = db.query(
      "INSERT INTO events(id,created,raw) VALUES(?,?,?)",
    );
    const findEvent = db.query<{ seq: number; raw: string }, [string]>(
      "SELECT seq,raw FROM events WHERE id=?",
    );
    const readEvents = db.query<
      { seq: number; created: number; raw: string },
      [number]
    >("SELECT seq,created,raw FROM events WHERE seq>? ORDER BY seq LIMIT 1");

    const lookup = registry.query<{ size: number }, [string, string]>(
      "SELECT size FROM files JOIN project_files USING(id) WHERE project_id=? AND id=?",
    );
    const findFile = (id: string) => lookup.get(project.id, id);
    const addFile = registry.transaction((id: string, size: number) => {
      indexFile.run(id, size);
      registry
        .query("INSERT OR IGNORE INTO project_files VALUES(?,?)")
        .run(project.id, id);
    });
    const builds = playtests(registry, files, project.id, store);
    const waiters = new Set<() => void>();
    const peers = new Map<string, { keyId: string; value: Presence }>();
    let revision: string = randomUUID();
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

    return {
      active: 0,
      writes: 0,
      lastUsed: Date.now(),
      prune,
      notify,
      peers,
      close() {
        notify();
        if (db !== registry) {
          db.clearQueryCache();
          db.close();
        }
      },
      async handle(
        req: Request,
        path: string,
        url: URL,
        headers: Record<string, string>,
      ) {
        const method = req.method;
        const out = (data: unknown, status = 200) =>
          Response.json(data, { headers, status });
        const error = (message: string, status = 400) =>
          out({ error: message }, status);

        const settings = path === "projects/" + project.id + "/settings";
        const blocked = () =>
          projectOperation(path, project.id) && archived.get(project.id);
        const linkAdmin =
          (method === "GET" && ["invites", "playtests"].includes(path)) ||
          (method === "DELETE" &&
            /^(invites|playtests)\/[a-zA-Z0-9-]+$/.test(path));
        if (!linkAdmin && blocked()) return error(paused, 503);
        if (
          method === "GET" &&
          /^playtests\/[\w-]{43}(\/download)?$/.test(path)
        )
          return builds.serve(path);
        const offered = req.headers.get("X-Shed-Protocol");
        const clientVersion = req.headers.get("X-Shed-Version");
        const runner =
          path.startsWith("runners/") &&
          (path.startsWith("runners/parts/") ||
            ["redeem", "next", "ack", "progress", "finish"].includes(
              path.slice(8),
            ));
        if (runner && (!offered || !validRelease(clientVersion)))
          return error(
            "Update this runner to a versioned release of Shed.",
            426,
          );
        if (offered !== null && !/^[1-9][0-9]{0,4}$/.test(offered))
          return error("Invalid protocol version.", 426);
        const protocol = Number(offered ?? 1);
        if (!compatible(VERSION, protocol))
          return error(incompatibility(VERSION, protocol), 426);
        try {
          if (method === "POST" && path === "join") {
            const { code, claim } = await body(req, 4096);
            if (
              !isText(code, 128) ||
              (claim !== undefined &&
                (typeof claim !== "string" || !isFileId(claim)))
            )
              return error(unavailable, 403);
            const scope =
              /^\/p\/([a-f0-9-]{36})\/v1\/join$/.exec(url.pathname)?.[1] || "";
            return out(redeem.immediate(code, scope, claim));
          }
          const token = req.headers.get("authorization") || "";
          const digest = hash(token.slice(7));
          const authorized = () => {
            const key = token.startsWith("Bearer ")
              ? keyLookup.get(
                  sessionHash === digest ? hash(env.SHED_OWNER_KEY!) : digest,
                )
              : null;
            if (!key) throw new Failure(401, "Invalid or revoked key.");
            if (blocked() && !(linkAdmin && key.owner))
              throw new Failure(503, paused);
            return key;
          };
          const upload = async (
            id: string,
            part: boolean,
            valid: () => unknown,
            done?: (size: number) => void,
          ) => {
            if (uploading >= 4 || files.busy || store.busy(id))
              return error("Storage is busy. Retry shortly.", 429);
            uploading++;
            try {
              const bytes = await bytesFrom(
                req,
                part ? 8388608 : MAX_FILE,
                uploadTimeout,
              );
              if (!valid()) return error("Upload authorization expired.", 403);
              if (bytes.byteLength > (part ? 8388608 : MAX_FILE))
                return error("File too large.", 413);
              if (hash(bytes) !== id)
                return error("File checksum mismatch.", 422);
              if (
                part ||
                !registry.query("SELECT 1 FROM files WHERE id=?").get(id)
              )
                await files.write(id, bytes);
              if (part) store.record(project.id, id, bytes.byteLength);
              else {
                if (!valid())
                  return error("Upload authorization expired.", 403);
                addFile(id, bytes.byteLength);
              }
              if (!valid()) return error("Upload authorization expired.", 403);
              done?.(bytes.byteLength);
              return out({ id, size: bytes.byteLength }, 201);
            } finally {
              uploading--;
            }
          };
          if (path === "runners" || path.startsWith("runners/"))
            return await runners.handle({
              uploadPart: (id, valid, done) => upload(id, true, valid, done),
              reusePart: async (id, size, valid, done) => {
                if (checking >= 2 || files.busy || store.busy(id))
                  return out({ reused: false, stop: true });
                checking++;
                try {
                  if (!(await files.matches(id, size)))
                    return out({ reused: false, stop: true });
                  if (!valid()) return error("Build upload not active.", 403);
                  store.record(project.id, id, size);
                  done(size);
                  return out({ id, reused: true });
                } finally {
                  checking--;
                }
              },
              createLink: builds.create,
              download: (build) => builds.downloadBuild(build, headers),
              path,
              req,
              authorized,
              body,
              out,
              error,
              project: byId.get(project.id)!,
            });
          const key = authorized();
          if (settings && method === "POST") {
            if (!key.owner) return error("Owner access required.", 403);
            const update = await body(req, 4096);
            if (!authorized().owner)
              return error("Owner access required.", 403);
            const previous = byId.get(project.id)!;
            const hidden = !!archived.get(project.id);
            if (
              update.previousName !== previous.name ||
              update.previousArchived !== hidden
            )
              return error(
                "Project changed. Refresh projects and try again.",
                409,
              );
            if (
              typeof update.archived === "boolean" &&
              update.name === undefined
            ) {
              if (update.archived) {
                if (
                  scopes.get(project.id)?.writes ||
                  db
                    .query(
                      "SELECT 1 FROM runner_jobs WHERE state IN ('queued','running') LIMIT 1",
                    )
                    .get()
                )
                  return error(
                    "Finish active transfers and finish or cancel runner jobs before archiving.",
                    409,
                  );
                peers.clear();
              }
              registry
                .query("UPDATE project SET archived=? WHERE id=?")
                .run(Number(update.archived), project.id);
            } else if (
              update.name !== undefined &&
              update.archived === undefined
            ) {
              const name = checkedName(update.name, project.id);
              registry
                .query("UPDATE project SET name=? WHERE id=?")
                .run(name, project.id);
            } else return error("Choose a name or an archive action.");
            notify(true);
            return out({
              ...entry(byId.get(project.id)!),
              archived: !!archived.get(project.id),
            });
          }
          if (method === "POST" && path === "diagnostics") {
            if (files.busy)
              return error("Storage is busy. Retry after migration.", 409);
            const result = await files.check();
            authorized();
            return out({
              active: result.active,
              bytes: result.bytes,
              count: result.count,
            });
          }
          if (path === "playtests" && method === "GET")
            return out(builds.list());
          if (path === "playtests" && method === "POST") {
            const data = await body(req, 100000);
            authorized();
            const result = builds.create(data);
            return result
              ? out(result, 201)
              : error("Choose a ZIP archive and upload all parts first.");
          }
          if (path.startsWith("playtests/") && method === "DELETE")
            return builds.revoke(path.slice(10))
              ? out({ removed: true })
              : error("Unknown link.", 404);
          if (path === "projects") {
            if (method === "GET") {
              const rows = directory.all().map(entry);
              const hidden = new Set(
                registry
                  .query<{ id: string }, []>(
                    "SELECT id FROM project WHERE archived=1",
                  )
                  .all()
                  .map((row) => row.id),
              );
              const projects = rows.filter((row) => !hidden.has(row.id));
              if (url.searchParams.get("view") !== "directory")
                return out(projects);
              const rootProject = rows[0];
              const unused =
                rootProject.name === "Default" &&
                !rootProject.repo &&
                !registry.query("SELECT 1 FROM project_copy LIMIT 1").get() &&
                !registry.query("SELECT 1 FROM events LIMIT 1").get();
              return out({
                owner: !!key.owner,
                projects,
                archivedCount: hidden.size,
                archived: key.owner
                  ? rows.filter((row) => hidden.has(row.id))
                  : undefined,
                emptyRoot: unused ? rootProject.id : undefined,
              });
            }
            if (method === "POST") {
              if (!key.owner)
                return error(
                  "Only the server owner can share a new project.",
                  403,
                );
              const { name, repo = "" } = await body(req, 4096);
              if (!authorized().owner)
                return error("Owner access required.", 403);
              if (
                typeof repo !== "string" ||
                repo.length > 1024 ||
                (repo && (!remotePattern.test(repo) || !repositoryId(repo)))
              )
                return error("Use a Git remote without credentials.");
              return out(entry(createProject.immediate(name, repo)), 201);
            }
          }
          if (path === "storage" || path.startsWith("storage/")) {
            if (method === "GET" && path === "storage") {
              if (!key.owner) return out(files.status());
              const capacity = await usage.capacity();
              if (!authorized().owner)
                return error("Owner access required.", 403);
              return out({ ...files.status(), capacity });
            }
            if (!key.owner) return error("Owner access required.", 403);
            if (method === "GET" && path === "storage/usage") {
              const report = await usage.usage();
              if (!authorized().owner)
                return error("Owner access required.", 403);
              return out(report);
            }
            if (method === "POST" && path === "storage/cancel") {
              files.cancel();
              return out(files.status());
            }
            const input = method === "DELETE" ? {} : await body(req, 4096);
            authorized();
            if (uploading || checking || files.busy || sweeping)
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
              serverId,
              instance,
              project: byId.get(project.id)!,
              owner: !!key.owner,
              storage: files.name,
              ...sender,
            });
          if (
            path === "keys" ||
            path.startsWith("keys/") ||
            path === "invites" ||
            path.startsWith("invites/")
          ) {
            if (!key.owner) return error("Owner access required.", 403);
            if (method === "GET" && path === "invites")
              return out(
                registry
                  .query(
                    "SELECT digest AS id,label,expires FROM invites WHERE coalesce(project_id,?)=? AND expires>? ORDER BY expires",
                  )
                  .all(readProject.get()!.id, project.id, Date.now()),
              );
            if (method === "DELETE" && path.startsWith("invites/")) {
              const removed = registry
                .query(
                  "DELETE FROM invites WHERE digest=? AND coalesce(project_id,?)=?",
                )
                .run(path.slice(8), readProject.get()!.id, project.id);
              return removed.changes
                ? out({ removed: true })
                : error("Unknown invitation.", 404);
            }
            if (method === "GET" && path === "keys")
              return out(
                registry
                  .query(
                    "SELECT id,label FROM keys WHERE owner=0 ORDER BY label",
                  )
                  .all(),
              );
            if (method === "DELETE" && path.startsWith("keys/")) {
              const id = path.slice(5);
              if (
                !registry
                  .query("DELETE FROM keys WHERE owner=0 AND id=?")
                  .run(id).changes
              )
                return error("Unknown member.", 404);
              registry
                .query("DELETE FROM join_receipts WHERE key_id=?")
                .run(id);
              for (const scope of scopes.values()) {
                for (const [device, p] of scope.peers)
                  if (p.keyId === id) scope.peers.delete(device);
                scope.notify(true);
              }
              return out({ removed: true });
            }
            if (method === "POST" && (path === "keys" || path === "invites")) {
              const { label, key: custom } = await body(req, 4096);
              authorized();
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
              registry
                .query("DELETE FROM invites WHERE expires<=?")
                .run(Date.now());
              registry
                .query("DELETE FROM join_receipts WHERE expires<=?")
                .run(Date.now());
              registry
                .query("INSERT INTO invites VALUES(?,?,?,?)")
                .run(hash(code), label.trim(), expires, project.id);
              return out({ code, expires }, 201);
            }
          }
          if (!path.startsWith("projects/" + project.id + "/"))
            return error("Unknown project.", 404);
          const resource = path.slice(("projects/" + project.id + "/").length);
          if (resource === "bundle" || resource.startsWith("bundle/")) {
            if (project.repo && method !== "DELETE")
              return error("Use the configured Git remote instead.", 409);
            if (method === "GET" && resource === "bundle")
              return out({ copy: copyInfo.get() });
            const sha = resource.slice(7);
            if (!isFileId(sha)) return error("Choose a valid project copy.");
            const changed = () =>
              error(
                "This project copy changed. Reopen the project and review it again.",
                409,
              );
            if (method === "GET") {
              const row = db
                .query<{ data: Uint8Array }, [string]>(
                  "SELECT data FROM project_copy WHERE slot=1 AND sha=?",
                )
                .get(sha);
              if (!row) return changed();
              if (row.data.length > MAX_BUNDLE || hash(row.data) !== sha)
                return error(
                  "The stored copy is damaged. Ask the owner to publish it again.",
                  422,
                );
              return new Response(new Uint8Array(row.data), {
                headers: {
                  ...headers,
                  "Content-Type": "application/octet-stream",
                },
              });
            }
            if (!key.owner)
              return error(
                "Only the owner can publish or remove a project copy.",
                403,
              );
            if (method === "DELETE") {
              if (
                !db
                  .query("DELETE FROM project_copy WHERE slot=1 AND sha=?")
                  .run(sha).changes
              )
                return changed();
              return out({ removed: true });
            }
            if (method === "PUT") {
              const bytes = await bytesFrom(req, MAX_BUNDLE, uploadTimeout);
              if (!authorized().owner)
                return error("Owner access required.", 403);
              const header =
                /^# v2 git bundle\n([a-f0-9]{40}) refs\/heads\/(main|master)\n\nPACK\x00\x00\x00\x02/.exec(
                  bytes.subarray(0, 100).toString("latin1"),
                );
              if (
                !header ||
                bytes.length < header[0].length + 24 ||
                hash(bytes) !== sha
              )
                return error("Invalid project copy.", 422);
              if (
                (copyInfo.get()?.sha ?? "") !==
                (url.searchParams.get("previous") ?? "")
              )
                return changed();
              db.query(
                "INSERT OR REPLACE INTO project_copy VALUES(1,?,?,?,?,?)",
              ).run(sha, header[2], header[1], Date.now(), bytes);
              return out({ copy: copyInfo.get() }, 201);
            }
            return error("Unsupported method.", 405);
          }
          if (method === "POST" && resource === "events") {
            const event: WriteEvent = await body(req);
            authorized();
            if (!validEvent(event)) return error("Invalid event.");
            if (["message", "entry"].includes(contentKind(event.kind))) {
              for (const file of event.payload.files) {
                if (file.hash && !findFile(file.hash))
                  return error("Upload the referenced file first.", 409);
              }
            }
            const raw = JSON.stringify({ ...event, ...sender });
            const prior = findEvent.get(event.id);
            if (prior) {
              const { keyId, label } = JSON.parse(prior.raw);
              if (prior.raw !== JSON.stringify({ ...event, keyId, label }))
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
              serverTime: Date.now(),
              more,
              revision,
              projectName:
                cursor === revision ? undefined : byId.get(project.id)!.name,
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
            if (data.files) data.files = data.files.filter(presencePath);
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
          const part = resource.startsWith("parts/");
          if (
            (part || resource.startsWith("files/")) &&
            isFileId(resource.slice(6))
          ) {
            const id = resource.slice(6);
            const found = findFile(id);
            if (!part && method === "GET") {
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
              if (!part && found) return out({ id, size: found.size });
              return await upload(id, part, authorized);
            }
          }
          return error("Unknown endpoint.", 404);
        } catch (e) {
          if (e instanceof Failure) return error(e.message, e.status);
          return error("Sync storage unavailable.", 503);
        }
      },
    };
  }
  const cleanup = setInterval(() => {
    for (const [id, scoped] of scopes) {
      scoped.prune();
      if (
        id !== project.id &&
        !scoped.active &&
        Date.now() - scoped.lastUsed > 300000
      ) {
        scoped.close();
        scopes.delete(id);
      }
    }
  }, 5000);
  const instance = randomUUID();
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
      if (
        (method === "GET" || method === "HEAD") &&
        /^\/(?:p\/[a-f0-9-]{36}\/?)?$/.test(url.pathname)
      )
        return welcome(method, headers);
      const prefix = /^\/p\/([a-f0-9-]{36})(?=\/v1\/)/.exec(url.pathname);
      const route = url.pathname.slice(prefix?.[0].length ?? 0);
      if (!route.startsWith(base)) return error("Unknown endpoint.", 404);

      const path = route.slice(base.length);
      const direct = /^projects\/([^/]+)\//.exec(path);
      const id = prefix?.[1] ?? direct?.[1] ?? project.id;
      const selected = byId.get(id);
      if (!selected) return error("Unknown project.", 404);
      if (method === "GET" && path === "version") return out(VERSION);
      if (method === "GET" && path === "instance") return out({ instance });
      try {
        let scoped = scopes.get(id);
        if (!scoped) {
          scoped = openProject(selected);
          scopes.set(id, scoped);
        }
        const write =
          method !== "GET" &&
          projectOperation(path, id) &&
          !path.startsWith("projects/" + id + "/presence");
        if (write) scoped.writes++;
        scoped.active++;
        try {
          return await scoped.handle(req, path, url, headers);
        } finally {
          if (write) scoped.writes--;
          scoped.active--;
          scoped.lastUsed = Date.now();
        }
      } catch {
        return error("Project storage unavailable.", 503);
      }
    },
  });
  return {
    server,
    generatedOwner,
    project,
    collect,
    async close() {
      const closingReport = usage.close();
      clearInterval(collector);
      clearInterval(cleanup);
      for (const scoped of scopes.values()) scoped.notify();
      await server.stop(true);
      await closingReport;
      await sweeping;
      for (const scoped of scopes.values()) scoped.close();
      try {
        await files.close();
      } finally {
        try {
          db.clearQueryCache();
          db.close();
        } finally {
          release();
        }
      }
    },
  };
}
class HostFailure extends Error {}

function createOwnerKey(path: string) {
  const pending = path + ".tmp";
  if (existsSync(pending) && lstatSync(pending).isFile()) unlinkSync(pending);
  stageOwner(pending);
  try {
    linkSync(pending, path);
  } finally {
    try {
      unlinkSync(pending);
    } catch {}
  }
}
async function managedServer() {
  const input = createInterface({ input: process.stdin });
  const lines = input[Symbol.asyncIterator]();
  const first = await lines.next();
  const login = /^start ([a-f0-9]{64})$/.exec(first.value ?? "");
  if (!login) throw Error();
  const folder = process.env.SHED_DATA;
  const port = Number(process.env.SHED_PORT);
  if (!folder || !Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error();
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, "owner.key");
  if (!existsSync(path)) {
    if (existsSync(join(folder, "shed.sqlite")))
      throw new HostFailure("credential");
    createOwnerKey(path);
  }
  let info = lstatSync(path);
  if (info.nlink === 2 && existsSync(path + ".tmp")) {
    const pending = lstatSync(path + ".tmp");
    if (
      pending.isFile() &&
      pending.ino === info.ino &&
      pending.dev === info.dev
    ) {
      unlinkSync(path + ".tmp");
      info = lstatSync(path);
    }
  }
  if (!info.isFile() || info.nlink !== 1) throw new HostFailure("permissions");
  if (info.size !== 64) throw new HostFailure("credential");
  if (process.platform !== "win32" && info.mode & 0o077) {
    chmodSync(path, 0o600);
    if (lstatSync(path).mode & 0o077) throw new HostFailure("permissions");
  }
  const key = readFileSync(path, "utf8");
  if (!/^[a-f0-9]{64}$/.test(key)) throw new HostFailure("credential");
  const service = startSync(
    {
      SHED_DATA: folder,
      SHED_HOST: "127.0.0.1",
      SHED_PORT: String(port),
      SHED_OWNER_KEY: key,
    },
    undefined,
    hash(login[1]),
  );
  console.log("ready " + service.server.port + " " + hash(key));
  await lines.next();
  await service.close();
}
if (import.meta.main && process.argv[2] === "--managed") {
  managedServer()
    .then(() => process.exit(0))
    .catch((e) => {
      console.log(
        e instanceof HostFailure
          ? e.message
          : e?.code === "EADDRINUSE"
            ? "busy"
            : "failed",
      );
      process.exit(1);
    });
} else if (import.meta.main) {
  if (process.argv[2] === "--version") {
    console.log("Shed sync " + APP_VERSION + " / protocol " + PROTOCOL);
    process.exit(0);
  }
  if (process.argv.length > 2) {
    try {
      await backupCommand(
        process.argv.slice(2),
        process.env.SHED_DATA || ".shed-sync",
      );
    } catch (e) {
      console.error(
        e instanceof Error && e.constructor === Error
          ? e.message
          : "Backup operation failed. Check paths, permissions, free space and database integrity.",
      );
      process.exit(1);
    }
    process.exit(0);
  }
  const { server, generatedOwner } = startSync(process.env);
  console.log("Shed sync at " + server.url);
  if (generatedOwner) {
    console.log(
      "Private owner key saved to " +
        resolve(process.env.SHED_DATA || ".shed-sync", "owner.key").replace(
          /[\x00-\x1f\x7f-\x9f]/g,
          "?",
        ),
    );
    console.log(
      "Open the server address for setup instructions. Save the key privately. Never send it to teammates.",
    );
  }
}
