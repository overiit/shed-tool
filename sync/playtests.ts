import type { Database } from "bun:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { isFileId, isText } from "./protocol";
import type { createStorage } from "./storage";

type Build = {
  id: string;
  name: string;
  revision: string;
  expires: number;
  bytes: number;
  parts: string;
  downloads: number;
};
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function buildStore(
  db: Database,
  storage: ReturnType<typeof createStorage>,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS playtests(project TEXT,id TEXT PRIMARY KEY,digest TEXT UNIQUE,name TEXT,revision TEXT,expires INTEGER,bytes INTEGER,parts TEXT,downloads INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS build_parts(project TEXT,id TEXT,touched INTEGER,PRIMARY KEY(project,id));
    CREATE INDEX IF NOT EXISTS build_part_id ON build_parts(id);
    CREATE INDEX IF NOT EXISTS file_references ON project_files(id);
  `);
  const record = db.transaction((project: string, id: string, size: number) => {
    db.query("INSERT OR IGNORE INTO files VALUES(?,?)").run(id, size);
    db.query("INSERT OR REPLACE INTO build_parts VALUES(?,?,?)").run(
      project,
      id,
      Date.now(),
    );
  });
  let deleting = "";
  const unused = db.query<{ id: string }, [number]>(`SELECT id FROM build_parts
    WHERE id NOT IN (SELECT value FROM playtests,json_each(playtests.parts))
    GROUP BY id HAVING MAX(touched) < ? LIMIT 128`);
  return {
    record,
    busy: (id: string) => deleting === id,
    async sweep(ready: () => boolean) {
      db.query("DELETE FROM playtests WHERE expires<=?").run(Date.now());
      const cutoff = Date.now() - 86400000;
      for (const { id } of unused.all(cutoff)) {
        if (!ready() || storage.busy) break;
        if (
          db
            .query("SELECT 1 FROM build_parts WHERE id=? AND touched>=?")
            .get(id, cutoff)
        )
          continue;
        if (!db.query("SELECT 1 FROM project_files WHERE id=?").get(id)) {
          deleting = id;
          try {
            await storage.removeBuildPart(id);
            db.query("DELETE FROM files WHERE id=?").run(id);
          } finally {
            deleting = "";
          }
        }
        db.query("DELETE FROM build_parts WHERE id=?").run(id);
      }
    },
  };
}
export function playtests(
  db: Database,
  storage: ReturnType<typeof createStorage>,
  project: string,
  store: ReturnType<typeof buildStore>,
) {
  const find = db.query<{ size: number }, [string, string]>(
    "SELECT size FROM build_parts JOIN files USING(id) WHERE project=? AND id=?",
  );
  function downloadBuild(
    build: Pick<Build, "name" | "parts" | "bytes"> & { id?: string },
    headers: Record<string, string>,
  ) {
    const parts = JSON.parse(build.parts) as string[];
    db.query(
      "UPDATE build_parts SET touched=? WHERE project=? AND id IN (SELECT value FROM json_each(?))",
    ).run(Date.now(), project, build.parts);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        for (;;) {
          if (!reader) {
            const next = parts.shift();
            if (!next) {
              c.close();
              if (build.id)
                db.query(
                  "UPDATE playtests SET downloads=downloads+1 WHERE id=?",
                ).run(build.id);
              return;
            }
            reader = storage.read(next).stream().getReader();
          }
          const result = await reader.read();
          if (result.done) {
            reader = undefined;
            continue;
          }
          c.enqueue(result.value);
          return;
        }
      },
      async cancel() {
        await reader?.cancel();
      },
    });
    return new Response(body, {
      headers: {
        ...headers,
        "Content-Type": "application/zip",
        "Content-Length": String(build.bytes),
        "Content-Disposition": 'attachment; filename="' + build.name + '"',
      },
    });
  }
  return {
    downloadBuild,
    list() {
      return db
        .query(
          "SELECT id,name,revision,expires,bytes,downloads FROM playtests WHERE project=? AND expires>? ORDER BY rowid DESC",
        )
        .all(project, Date.now());
    },
    revoke(id: string) {
      return (
        db
          .query("DELETE FROM playtests WHERE project=? AND id=?")
          .run(project, id).changes > 0
      );
    },
    create({ name, revision, days, parts }: Record<string, any>) {
      if (
        !isText(name, 150) ||
        !/^[-a-zA-Z0-9_ .()+]+\.zip$/i.test(name) ||
        !isText(revision, 160) ||
        !Number.isInteger(days) ||
        days < 1 ||
        days > 30 ||
        !Array.isArray(parts) ||
        !parts.length ||
        parts.length > 1024
      )
        return;
      let bytes = 0;
      for (const part of parts) {
        const size =
          isFileId(part) && !store.busy(part) && find.get(project, part)?.size;
        if (!size) return;
        bytes += size;
      }
      const id = randomUUID(),
        token = randomBytes(32).toString("base64url"),
        expires = Date.now() + days * 86400000;
      db.query(
        "UPDATE build_parts SET touched=? WHERE project=? AND id IN (SELECT value FROM json_each(?))",
      ).run(Date.now(), project, JSON.stringify(parts));
      db.query(
        "INSERT INTO playtests(project,id,digest,name,revision,expires,bytes,parts) VALUES(?,?,?,?,?,?,?,?)",
      ).run(
        project,
        id,
        digest(token),
        name,
        revision,
        expires,
        bytes,
        JSON.stringify(parts),
      );
      return { id, token, expires, bytes };
    },
    serve(path: string) {
      const [, token, download] = path.split("/");
      const build = db
        .query<Build, [string, string, number]>(
          "SELECT * FROM playtests WHERE project=? AND digest=? AND expires>?",
        )
        .get(project, digest(token), Date.now());
      const headers = {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      };
      if (!build)
        return new Response("This playtest link has expired or been revoked.", {
          status: 404,
          headers,
        });
      if (!download) {
        const revision = build.revision
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
        return new Response(
          `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Shed playtest</title>
        <style>body{background:#1b201f;color:#f3f2e9;font:16px/1.6 system-ui;margin:14vh auto;padding:24px;max-width:510px;overflow-wrap:anywhere}small,p{color:#bdc6bd}a{display:inline-block;padding:10px 18px;background:#d7e6bc;border-radius:6px;color:#192313;text-decoration:none;font-weight:600}</style>
        <small>SHED / PLAYTEST</small><h1>${build.name}</h1><p>${revision}</p><a href="${token}/download">Download ZIP (${(build.bytes / 1048576).toFixed(1)} MB)</a>
        <p>Available until ${new Date(build.expires).toUTCString()}. Extract the archive before launching. Only run builds from people you trust.</p>`,
          {
            headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
          },
        );
      }
      return downloadBuild(build, headers);
    },
  };
}
