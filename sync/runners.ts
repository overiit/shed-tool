import { validCheck, type BuildCheck } from "./runner-check";
import { type Database } from "bun:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import {
  BUILD_CHUNK,
  isFileId,
  isText,
  isId,
  validStage,
  type Project,
} from "./protocol";
import { VERSION, compatible } from "./version";
import { validScope, allowed, type RunnerScope } from "./runner-scope";

type Member = { id: string; owner: number };
type Route = {
  reusePart: (
    id: string,
    size: number,
    valid: () => boolean,
    done: (size: number) => void,
  ) => Promise<Response>;
  uploadPart: (
    hash: string,
    valid: () => boolean,
    done: (size: number) => void,
  ) => Promise<Response>;
  createLink: (data: Record<string, unknown>) => unknown;
  download: (build: { name: string; parts: string; bytes: number }) => Response;
  path: string;
  req: Request;
  authorized: () => Member;
  project: Project;
  body: (request: Request, limit?: number) => Promise<any>;
  out: (data: unknown, status?: number) => Response;
  error: (message: string, status?: number) => Response;
};
type Device = {
  id: string;
  name: string;
  platform: string;
  actions: string;
  approved: number;
  seen: number;
  access: string;
};
type Job = {
  id: string;
  device: string;
  sender: string;
  state: string;
  payload: string;
  result: string;
  updated: number;
};
type RunnerVersion = { release: string; protocol: number };
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const issue = () => randomBytes(32).toString("base64url");
const sha = (s: unknown) =>
  typeof s === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s);
function validActions(actions: unknown, builds: unknown) {
  return (
    Array.isArray(actions) &&
    actions.length <= 32 &&
    actions.every((name) => isText(name, 64)) &&
    new Set(actions).size === actions.length &&
    Array.isArray(builds) &&
    builds.length <= 32 &&
    builds.every((name) => actions.includes(name)) &&
    new Set(builds).size === builds.length
  );
}
const maxBody = 48 * 1024 * 1024;
const canUse = (d: Device, m: Member) => !!m.owner || d.access === m.id;

export class RunnerRoutes {
  private waiting = new Map<string, () => void>();

  private waitForJob(device: string, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", wake);
        this.waiting.delete(device);
        resolve();
      };
      const timer = setTimeout(wake, 2000);
      this.waiting.set(device, wake);
      signal.addEventListener("abort", wake, { once: true });
      if (signal.aborted) wake();
    });
  }

  private checks = new Map<string, { time: number; check: BuildCheck }>();
  private db: Database;
  constructor(db: Database) {
    this.db = db;
    db.exec(`
 CREATE TABLE IF NOT EXISTS runner_outputs(device TEXT PRIMARY KEY,builds TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS runner_builds(job TEXT PRIMARY KEY,revision TEXT NOT NULL,name TEXT,bytes INTEGER,parts TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS runner_exports(job TEXT PRIMARY KEY,action TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS runner_parts(job TEXT,hash TEXT,size INTEGER,touched INTEGER,PRIMARY KEY(job,hash));
 CREATE TABLE IF NOT EXISTS runner_codes(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS runner_invites(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL, device TEXT NOT NULL, scope TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS runner_scope(device TEXT PRIMARY KEY, ceiling TEXT NOT NULL, scope TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS runner_versions(device TEXT PRIMARY KEY, release TEXT NOT NULL, protocol INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS runners(id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, actions TEXT NOT NULL, seen INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0, access TEXT NOT NULL DEFAULT '');
 CREATE TABLE IF NOT EXISTS runner_jobs(id TEXT PRIMARY KEY, device TEXT NOT NULL, sender TEXT NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL, result TEXT NOT NULL DEFAULT '{}', updated INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS runner_state ON runner_jobs(device,state);
 CREATE TABLE IF NOT EXISTS runner_log(seq INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, batch TEXT NOT NULL, events TEXT NOT NULL, UNIQUE(job,batch));
 `);
  }
  async handle({
    path,
    req,
    authorized,
    out,
    error,
    body,
    project,
    uploadPart,
    reusePart,
    createLink,
    download,
  }: Route) {
    const db = this.db;
    const stamp = (id: string) =>
      db
        .query("INSERT OR REPLACE INTO runner_versions VALUES(?,?,?)")
        .run(
          id,
          req.headers.get("X-Shed-Version"),
          Number(req.headers.get("X-Shed-Protocol")),
        );
    const action = path.slice("runners/".length);
    const post = req.method === "POST";
    const runner = () => {
      const token = req.headers.get("authorization") || "";
      return token.startsWith("Bearer device_")
        ? db
            .query<Device, [string]>("SELECT * FROM runners WHERE digest=?")
            .get(digest(token.slice(7)))
        : null;
    };
    const job = (id: string) =>
      db
        .query<Job, [string]>(
          "SELECT id,device,sender,state,updated,result FROM runner_jobs WHERE id=?",
        )
        .get(id);
    const device = (id: string) =>
      db.query<Device, [string]>("SELECT * FROM runners WHERE id=?").get(id);
    let now = Date.now();
    const policy = (id: string) =>
      db
        .query<{ ceiling: RunnerScope; scope: RunnerScope }, [string]>(
          "SELECT ceiling,scope FROM runner_scope WHERE device=?",
        )
        .get(id) ?? { ceiling: "both", scope: "both" };
    if (post && action === "redeem") {
      const {
        code,
        name,
        platform,
        actions,
        builds = [],
        limit = "both",
      } = await body(req, 32768);
      now = Date.now();
      if (
        !isText(code, 128) ||
        !isText(name, 64) ||
        !isText(platform, 80) ||
        !validScope(limit) ||
        !validActions(actions, builds)
      )
        return error("Invalid runner registration.");
      const key = "device_" + issue(),
        hash = digest(code);
      const accepted = db
        .transaction(() => {
          const invite = db
            .query<{ device: string; scope: string }, [string, number]>(
              "SELECT device,scope FROM runner_invites WHERE digest=? AND expires>?",
            )
            .get(hash, Date.now());
          if (invite) {
            if (invite.scope !== limit) return "mismatch";
            db.query("DELETE FROM runner_invites WHERE digest=?").run(hash);
          } else if (
            !db
              .query("DELETE FROM runner_codes WHERE digest=? AND expires>?")
              .run(hash, Date.now()).changes
          )
            return false;
          const id = invite?.device ?? randomUUID();
          db.query(
            "INSERT INTO runners(id,digest,name,platform,actions,seen) VALUES(?,?,?,?,?,?)",
          ).run(id, digest(key), name, platform, JSON.stringify(actions), now);
          db.query("INSERT OR REPLACE INTO runner_outputs VALUES(?,?)").run(
            id,
            JSON.stringify(builds),
          );
          stamp(id);
          db.query("INSERT INTO runner_scope VALUES(?,?,?)").run(
            id,
            limit,
            limit,
          );
          return id;
        })
        .immediate();
      if (accepted === "mismatch")
        return error(
          "The device permissions differ from the pairing code. Use the command shown in Set up.",
          403,
        );
      return accepted
        ? out({ id: accepted, key, project })
        : error("Pairing code expired or already used.", 403);
    }
    const expire = () => {
      db.query(
        "UPDATE runner_jobs SET state='failed',payload='',result=?,updated=? WHERE state IN ('queued','running') AND updated<?",
      ).run(
        JSON.stringify({
          error: "Runner lease expired. Review the workspace before retrying.",
          expired: true,
        }),
        now,
        now - 60000,
      );
      db.query("DELETE FROM runner_jobs WHERE updated<?").run(now - 86400000);
      db.exec(
        "DELETE FROM runner_log WHERE job NOT IN (SELECT id FROM runner_jobs)",
      );
      db.exec(
        "DELETE FROM runner_builds WHERE job NOT IN (SELECT id FROM runner_jobs);DELETE FROM runner_parts WHERE job NOT IN (SELECT job FROM runner_builds);DELETE FROM runner_exports WHERE job NOT IN (SELECT job FROM runner_builds)",
      );
      db.query("DELETE FROM runner_codes WHERE expires<?").run(now);
      db.query("DELETE FROM runner_invites WHERE expires<?").run(now);
    };
    const previous = (id: string) =>
      db
        .query<{ job: string; parts: string }, [string, number]>(
          `SELECT b.job,b.parts FROM runner_jobs current
       JOIN runner_exports e ON e.job=current.id
       JOIN runner_jobs old ON old.device=current.device AND old.sender=current.sender
       JOIN runner_exports prior ON prior.job=old.id AND prior.action=e.action
       JOIN runner_builds b ON b.job=old.id
       WHERE current.id=? AND old.state='done' AND b.expires>?
       ORDER BY old.updated DESC LIMIT 1`,
        )
        .get(id, Date.now());
    if ((req.method === "PUT" || post) && action.startsWith("parts/")) {
      const [, id, hash, extra] = action.split("/");
      if (!isId(id) || !isFileId(hash) || extra !== undefined)
        return error("Invalid build part.");
      const valid = () => {
        const d = runner();
        return (
          !!d?.approved &&
          !!db
            .query(
              "SELECT 1 FROM runner_jobs j JOIN runner_builds b ON b.job=j.id WHERE j.id=? AND j.device=? AND j.state='running' AND j.updated>? AND j.sender IN (SELECT id FROM keys WHERE owner=1 OR id=?) AND (SELECT COUNT(*) FROM runner_parts WHERE job=j.id AND hash<>?)<1024",
            )
            .get(id, d.id, Date.now() - 60000, d.access, hash)
        );
      };
      if (!valid()) return error("Build upload not active.", 403);
      const done = (size: number) =>
        db
          .query("INSERT OR REPLACE INTO runner_parts VALUES(?,?,?,?)")
          .run(id, hash, size, Date.now());
      if (post) {
        const source = previous(id);
        if (!source || !(JSON.parse(source.parts) as string[]).includes(hash))
          return out({ reused: false });
        const part = db
          .query<{ size: number }, [string, string]>(
            "SELECT size FROM runner_parts WHERE job=? AND hash=?",
          )
          .get(source.job, hash);
        if (!part) return out({ reused: false });
        return await reusePart(
          hash,
          part.size,
          () => valid() && previous(id)?.job === source.job,
          done,
        );
      }
      return await uploadPart(hash, valid, done);
    }
    if (post && ["next", "ack", "progress", "finish"].includes(action)) {
      if (!runner())
        return error(
          "Runner key revoked. Pair this computer again in Settings > Runners.",
          401,
        );
      const data = await body(req, action === "finish" ? maxBody : 262144);
      now = Date.now();
      const d = runner();
      if (!d)
        return error(
          "Runner key revoked. Pair this computer again in Settings > Runners.",
          401,
        );
      if (action === "next") stamp(d.id);
      db.query(
        "UPDATE runner_jobs SET state='cancelled',payload='',updated=? WHERE device=? AND state IN ('queued','running') AND sender NOT IN (SELECT id FROM keys WHERE owner=1 OR id=?)",
      ).run(Date.now(), d.id, d.access);
      db.query("UPDATE runners SET seen=? WHERE id=?").run(Date.now(), d.id);
      if (!d.approved) return out({ approved: false, cancel: true });
      if (action === "next") {
        if (data.actions !== undefined) {
          const builds = data.builds ?? [];
          if (!validActions(data.actions, builds))
            return error("Invalid action list.");
          db.query("INSERT OR REPLACE INTO runner_outputs VALUES(?,?)").run(
            d.id,
            JSON.stringify(builds),
          );
          db.query("UPDATE runners SET actions=? WHERE id=?").run(
            JSON.stringify(data.actions),
            d.id,
          );
        }
        const supportsChecks =
          data.checkVersion === 1 && allowed(policy(d.id).scope, "action");
        if (!supportsChecks || data.actions !== undefined)
          this.checks.delete(d.id);
        else if (data.check !== undefined) {
          if (
            JSON.stringify(data.checkFor) === d.actions &&
            validCheck(data.check, JSON.parse(d.actions).length)
          )
            this.checks.set(d.id, { time: now, check: data.check });
          else this.checks.delete(d.id);
        }
        const task = db
          .transaction(() => {
            if (
              db
                .query(
                  "SELECT id FROM runner_jobs WHERE device=? AND state='running' AND updated>=?",
                )
                .get(d.id, now - 60000)
            )
              return null;
            const work = db
              .query<Job, [string, number]>(
                "SELECT * FROM runner_jobs WHERE device=? AND state='queued' AND updated>=? ORDER BY updated LIMIT 1",
              )
              .get(d.id, now - 60000);
            if (!work) return null;
            db.query("UPDATE runner_jobs SET updated=? WHERE id=?").run(
              now + 60000,
              work.id,
            );
            return { task: JSON.parse(work.payload), sender: work.sender };
          })
          .immediate();
        const requestCheck =
          supportsChecks && now - (this.checks.get(d.id)?.time ?? 0) > 12000;
        const wait = data.wait === true && !task && !this.waiting.has(d.id);
        if (wait && !requestCheck && data.actions === undefined) {
          await this.waitForJob(d.id, req.signal);
          if (!runner()?.approved)
            return out({ approved: false, cancel: true });
          return out({ approved: true, task: null, pollAgain: true });
        }
        return out({
          approved: true,
          pollAgain: (wait && data.actions !== undefined) || undefined,
          requestCheck: requestCheck || undefined,
          task: task?.task ?? null,
          sender: task?.sender,
          reuse: !!task && !!previous(task.task.id),
        });
      }
      const task = isId(data.id) && job(data.id);
      if (
        action === "finish" &&
        task &&
        task.device === d.id &&
        ["done", "failed"].includes(task.state) &&
        task.result === JSON.stringify(data.result)
      )
        return out({ cancel: false });
      if (action === "ack") {
        if (
          !isId(data.claim) ||
          !task ||
          task.device !== d.id ||
          now - task.updated > 60000
        )
          return out({ accepted: false });
        if (task.state === "running")
          return out({
            accepted: JSON.parse(task.result).claim === data.claim,
          });
        if (task.state !== "queued") return out({ accepted: false });
        db.query(
          "UPDATE runner_jobs SET state='running',updated=?,payload='',result=? WHERE id=?",
        ).run(now, JSON.stringify({ claim: data.claim }), task.id);
        return out({ accepted: true });
      }
      if (
        !task ||
        task.device !== d.id ||
        task.state !== "running" ||
        now - task.updated > 60000
      )
        return out({ cancel: true });
      if (action === "progress") {
        if (!Array.isArray(data.events) || !isId(data.batch))
          return error("Invalid runner events.");
        if (data.events.length) {
          const bytes = db
            .query<{ size: number }, [string]>(
              "SELECT COALESCE(SUM(length(events)),0) AS size FROM runner_log WHERE job=?",
            )
            .get(task.id)!.size;
          const events = JSON.stringify(data.events);
          if (bytes + events.length <= 4 * 1024 * 1024)
            db.query(
              "INSERT OR IGNORE INTO runner_log(job,batch,events) VALUES(?,?,?)",
            ).run(task.id, data.batch, events);
          else
            db.query(
              "INSERT OR IGNORE INTO runner_log(job,batch,events) VALUES(?,'~truncated',?)",
            ).run(
              task.id,
              JSON.stringify([
                {
                  type: "warning",
                  text: "Runner log reached 4 MiB. Additional events may be missing.",
                },
              ]),
            );
        }
        const detail = JSON.parse(task.result);
        if (validStage(data.stage)) {
          detail.stage = data.stage;
          detail.percent =
            data.stage === "uploading" &&
            Number.isInteger(data.percent) &&
            data.percent >= 0 &&
            data.percent <= 100
              ? data.percent
              : undefined;
        }
        db.query("UPDATE runner_jobs SET updated=?,result=? WHERE id=?").run(
          Date.now(),
          JSON.stringify(detail),
          task.id,
        );
      } else {
        if (!data.result || typeof data.result !== "object")
          return error("Invalid runner result.");
        const archive = data.result.build;
        if (archive && !data.result.error) {
          const { name, parts } = archive;
          if (
            !isText(name, 150) ||
            !/^[-a-zA-Z0-9_ .()+]+\.zip$/i.test(name) ||
            !Array.isArray(parts) ||
            !parts.length ||
            parts.length > 1024
          )
            return error("Invalid runner archive.");
          const uploaded = new Map(
            db
              .query<{ hash: string; size: number; touched: number }, [string]>(
                "SELECT hash,size,touched FROM runner_parts WHERE job=?",
              )
              .all(task.id)
              .map((part) => [part.hash, part]),
          );
          let size = 0,
            first = Date.now();
          for (const [index, hash] of parts.entries()) {
            const record = uploaded.get(hash);
            if (!record?.size) return error("Build upload incomplete.");
            if (
              record.size > BUILD_CHUNK ||
              (index < parts.length - 1 && record.size !== BUILD_CHUNK)
            )
              return error("Invalid build part size.");
            size += record.size;
            first = Math.min(first, record.touched);
          }
          db.query(
            "UPDATE runner_builds SET name=?,bytes=?,parts=?,expires=? WHERE job=?",
          ).run(name, size, JSON.stringify(parts), first + 86400000, task.id);
        }
        db.query(
          "UPDATE runner_jobs SET state=?,result=?,updated=? WHERE id=?",
        ).run(
          data.result.error ? "failed" : "done",
          JSON.stringify(data.result),
          Date.now(),
          task.id,
        );
      }
      return out({ cancel: false });
    }
    const member = authorized();
    const outputs = (device: string): string[] =>
      JSON.parse(
        db
          .query<{ builds: string }, [string]>(
            "SELECT builds FROM runner_outputs WHERE device=?",
          )
          .get(device)?.builds ?? "[]",
      );
    if (req.method === "GET" && action === "builds") {
      expire();
      const selected = new URL(req.url).searchParams.get("job");
      if (selected !== null && !isId(selected)) return error("Invalid job ID.");
      return out(
        db
          .query(
            "SELECT b.job AS id,b.name,b.revision,b.bytes,b.expires FROM runner_builds b JOIN runner_jobs j ON j.id=b.job WHERE j.state='done' AND b.expires>? AND ((j.sender=? AND EXISTS (SELECT 1 FROM runners r WHERE r.id=j.device AND r.approved=1 AND r.access=j.sender)) OR ?=1) AND (? IS NULL OR b.job=?) ORDER BY b.expires DESC LIMIT 50",
          )
          .all(now, member.id, member.owner, selected, selected),
      );
    }
    if (!post && req.method === "GET" && !action) {
      expire();
      const checkFor = (
        d: Device & RunnerVersion & { scope?: RunnerScope },
      ) => {
        const current = this.checks.get(d.id);
        if (
          !d.approved ||
          !current ||
          !allowed(d.scope ?? "both", "action") ||
          now - d.seen > 15000 ||
          !compatible(VERSION, d.protocol)
        )
          return {};
        const checkTTL = Math.min(
          15000 - (now - d.seen),
          20000 - (now - current.time),
        );
        return checkTTL > 0 ? { check: current.check, checkTTL } : {};
      };
      return out(
        db
          .query<
            Device &
              RunnerVersion & { ceiling?: RunnerScope; scope?: RunnerScope },
            []
          >(
            "SELECT id,name,platform,actions,approved,seen,access,release,protocol,ceiling,scope FROM runners LEFT JOIN runner_versions v ON v.device=id LEFT JOIN runner_scope s ON s.device=id ORDER BY name",
          )
          .all()
          .filter((d) => canUse(d, member))
          .map(({ ceiling, ...d }) => ({
            ...d,
            limit: ceiling ?? "both",
            scope: d.scope ?? "both",
            actions: JSON.parse(d.actions),
            ...checkFor(d),
            builds: outputs(d.id),
            busy: !!db
              .query(
                "SELECT 1 FROM runner_jobs WHERE device=? AND state IN ('queued','running')",
              )
              .get(d.id),
            approved: !!d.approved,
            compatible: compatible(VERSION, d.protocol),
            online: now - d.seen <= 15000 && compatible(VERSION, d.protocol),
          })),
      );
    }
    if (!post) return error("Unknown runner route.", 404);
    if (action === "submit") {
      const data = await body(req, maxBody);
      now = Date.now();
      const sender = authorized();
      const d = isId(data.device) && device(data.device);
      if (!d || !d.approved || !canUse(d, sender))
        return error(
          "Runner not approved for this key. Choose another device or ask the owner to restore access.",
          403,
        );
      const version = db
        .query<RunnerVersion, [string]>(
          "SELECT release,protocol FROM runner_versions WHERE device=?",
        )
        .get(d.id);
      if (!version || !compatible(VERSION, version.protocol))
        return error("Update this runner before submitting work.", 426);
      if (Date.now() - d.seen > 15000)
        return error(
          "Runner offline. Restart it on that computer or select This computer in Runners.",
          409,
        );
      if (
        !isId(data.id) ||
        !sha(data.head) ||
        !sha(data.tree) ||
        typeof data.patch !== "string"
      )
        return error("Invalid workspace snapshot.");
      if (data.kind === "action") {
        if (!JSON.parse(d.actions).includes(data.action))
          return error("Action unavailable.", 403);
        if (
          data.expectsZip !== undefined &&
          data.expectsZip !== outputs(d.id).includes(data.action)
        )
          return error(
            "The output settings changed. Review the action in Runners before submitting.",
            409,
          );
      } else if (
        data.kind !== "agent" ||
        !["codex", "claude"].includes(data.request?.provider) ||
        typeof data.request?.prompt !== "string"
      )
        return error("Invalid runner job.");
      if (!allowed(policy(d.id).scope, data.kind))
        return error(
          "This runner does not allow this job type. Choose another runner or review its access in Settings.",
          403,
        );
      delete data.sender;
      if (data.kind === "agent") delete data.request.accounts;
      expire();
      if (
        db
          .query(
            "SELECT id FROM runner_jobs WHERE device=? AND state IN ('queued','running')",
          )
          .get(d.id)
      )
        return error("Runner busy. Choose another device.", 409);
      if (
        !db
          .query(
            "INSERT OR IGNORE INTO runner_jobs(id,device,sender,state,payload,updated) VALUES(?,?,?,'queued',?,?)",
          )
          .run(data.id, d.id, sender.id, JSON.stringify(data), Date.now())
          .changes
      )
        return error("Duplicate job.", 409);
      if (data.kind === "action" && outputs(d.id).includes(data.action)) {
        db.query("INSERT INTO runner_builds(job,revision) VALUES(?,?)").run(
          data.id,
          [
            d.name,
            d.platform,
            data.action,
            data.head.slice(0, 8),
            data.patch ? "with edits" : "",
          ]
            .filter(Boolean)
            .join(" / ")
            .slice(0, 160),
        );
        db.query("INSERT INTO runner_exports VALUES(?,?)").run(
          data.id,
          data.action,
        );
      }
      this.waiting.get(d.id)?.();
      return out({ id: data.id });
    }
    const data = await body(req, 4096);
    now = Date.now();
    const sender = authorized();
    if (
      action === "link" ||
      action === "manifest" ||
      action === "download" ||
      action === "remove-build"
    ) {
      const build =
        isId(data.id) &&
        db
          .query<
            { name: string; parts: string; revision: string; bytes: number },
            [string, number, string, number]
          >(
            "SELECT b.name,b.parts,b.revision,b.bytes FROM runner_builds b JOIN runner_jobs j ON j.id=b.job WHERE b.job=? AND b.expires>? AND j.state='done' AND ((j.sender=? AND EXISTS (SELECT 1 FROM runners r WHERE r.id=j.device AND r.approved=1 AND r.access=j.sender)) OR ?=1)",
          )
          .get(data.id, Date.now(), sender.id, sender.owner);
      if (!build) return error("Build unavailable or expired.", 404);
      if (action === "manifest")
        return out({
          bytes: build.bytes,
          name: build.name,
          parts: JSON.parse(build.parts),
        });
      if (action === "remove-build") {
        db.query("DELETE FROM runner_builds WHERE job=?").run(data.id);
        return out({ removed: true });
      }
      if (action === "download" && data.part !== undefined) {
        const parts = JSON.parse(build.parts);
        const index = data.part;
        if (!Number.isSafeInteger(index) || index < 0 || index >= parts.length)
          return error("Unknown build part.");
        const bytes = Math.min(BUILD_CHUNK, build.bytes - index * BUILD_CHUNK);
        return download({
          name: build.name,
          parts: JSON.stringify([parts[index]]),
          bytes,
        });
      }
      if (action === "download") return download(build);
      const link = createLink({
        ...build,
        parts: JSON.parse(build.parts),
        days: data.days,
      });
      return link
        ? out(link, 201)
        : error("Build unavailable or expired.", 404);
    }
    if (action === "status" || action === "cancel") {
      const task = isId(data.id) && job(data.id);
      if (!task || (task.sender !== sender.id && !sender.owner))
        return error("Unknown runner job.", 404);
      if (
        (task.state === "queued" || task.state === "running") &&
        now - task.updated > 60000
      )
        expire();
      if (action === "cancel") {
        db.query(
          "UPDATE runner_jobs SET state='cancelled',payload='',result='{}',updated=? WHERE id=? AND state IN ('queued','running')",
        ).run(now, task.id);
      }
      const final = job(task.id);
      if (!final) return error("This job has expired.", 404);
      const running =
        final.state === "running" ? JSON.parse(final.result) : undefined;
      const summary = {
        state: final.state,
        stage: running?.stage,
        percent: running?.percent,
        heartbeatMs: running
          ? Math.max(0, Date.now() - final.updated)
          : undefined,
      };
      if (data.summary === true)
        return out({
          ...summary,
          expired:
            final.state === "failed" &&
            JSON.parse(final.result).expired === true
              ? true
              : undefined,
        });
      const rows = db
        .query<{ seq: number; events: string }, [string, number]>(
          "SELECT seq,events FROM runner_log WHERE job=? AND seq>? ORDER BY seq LIMIT 8",
        )
        .all(task.id, Number.isSafeInteger(data.after) ? data.after : 0);
      return out({
        ...summary,
        result:
          rows.length < 8 && ["done", "failed"].includes(final.state)
            ? JSON.parse(final.result)
            : {},
        after: rows.at(-1)?.seq ?? data.after ?? 0,
        events: rows.flatMap((row) => JSON.parse(row.events)),
        more: rows.length === 8,
      });
    }
    if (!sender.owner)
      return error("Only the server owner can pair devices.", 403);
    if (action === "cancel-pair") {
      if (!isText(data.code, 128)) return error("Invalid pairing code.");
      const removed = db
        .query("DELETE FROM runner_codes WHERE digest=?")
        .run(digest(data.code)).changes;
      const invite = db
        .query("DELETE FROM runner_invites WHERE digest=?")
        .run(digest(data.code)).changes;
      return out({ removed: !!removed || !!invite });
    }
    if (action === "pair") {
      expire();
      const code = "pair_" + issue(),
        expires = Date.now() + 600000;
      const deviceId = data.scope === undefined ? undefined : randomUUID();
      if (deviceId) {
        if (!validScope(data.scope))
          return error("Choose a device capability.");
        db.query("INSERT INTO runner_invites VALUES(?,?,?,?)").run(
          digest(code),
          expires,
          deviceId,
          data.scope,
        );
      } else {
        db.query("INSERT INTO runner_codes VALUES(?,?)").run(
          digest(code),
          expires,
        );
      }
      return out({
        code,
        deviceId,
        expires,
        ttlMs: expires - Date.now(),
        project: project.id,
      });
    }
    const current = isId(data.id) && device(data.id);
    if (!current) return error("Unknown runner.", 404);
    if (action === "approve") {
      if (
        data.access &&
        !db.query("SELECT id FROM keys WHERE id=?").get(data.access)
      )
        return error("Unknown access key.");
      const previous = policy(current.id),
        scope = data.scope ?? previous.scope;
      if (
        !validScope(scope) ||
        (previous.ceiling !== "both" && previous.ceiling !== scope)
      )
        return error("Choose a capability offered by this device.");
      const access = data.access || "";
      db.transaction(() => {
        if (scope !== previous.scope || access !== current.access) {
          db.query(
            "UPDATE runner_jobs SET state='cancelled',payload='',result='{}',updated=? WHERE device=? AND state IN ('queued','running') AND (?=1 OR sender NOT IN (SELECT id FROM keys WHERE owner=1 OR id=?))",
          ).run(
            Date.now(),
            current.id,
            Number(scope !== previous.scope),
            access,
          );
        }
        db.query("INSERT OR REPLACE INTO runner_scope VALUES(?,?,?)").run(
          current.id,
          previous.ceiling,
          scope,
        );
        db.query("UPDATE runners SET approved=1,access=? WHERE id=?").run(
          access,
          current.id,
        );
      }).immediate();
      this.checks.delete(current.id);
      return out({ approved: true, scope });
    }
    if (action === "revoke") {
      this.checks.delete(current.id);
      db.transaction(() => {
        db.query("DELETE FROM runner_scope WHERE device=?").run(data.id);
        db.query("DELETE FROM runner_outputs WHERE device=?").run(data.id);
        db.query("DELETE FROM runner_versions WHERE device=?").run(data.id);
        db.query("DELETE FROM runners WHERE id=?").run(data.id);
        db.query(
          "UPDATE runner_jobs SET state='cancelled',payload='',result='{}' WHERE device=? AND state IN ('queued','running')",
        ).run(data.id);
      }).immediate();
      this.waiting.get(current.id)?.();
      return out({ removed: true });
    }
    return error("Unknown runner route.", 404);
  }
}
