import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isFileId, MAX_FILE } from "./protocol";
import { bucketSecrets } from "./storage-secrets";
import { APP_VERSION } from "./version";
import { checkObjects, projectHistory, type ObjectSource } from "./recovery";

const manifest = "shed-backup.json",
  pending = ".shed-incomplete",
  lease = ".shed-lease.sqlite";
const printable = (text: string) =>
  text.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "?");
const regular = (path: string) => {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1))
    throw Error("Expected an ordinary file without links.");
  return stat;
};
function directory(path: string) {
  if (!lstatSync(path).isDirectory())
    throw Error("Choose a directory without links.");
  return realpathSync(path);
}
function rejectInside(base: string, dest: string) {
  const suffix = relative(base, dest);
  if (!isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(".." + sep))
    throw Error("Keep backups outside the server data folder.");
}
export function lockData(root: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, lease);
  const check = () => {
    if (regular(join(root, pending)) || regular(join(root, manifest)))
      throw Error(
        "Incomplete restore or backup folder. Restore to a new empty data folder.",
      );
  };
  check();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) regular(file + suffix);
  const db = new Database(file, { create: true });
  try {
    db.exec("PRAGMA busy_timeout=0;PRAGMA journal_mode=memory;BEGIN EXCLUSIVE");
    check();
  } catch (e) {
    db.close();
    if ((e as { code?: string }).code === "SQLITE_BUSY")
      throw Error("Data folder is busy. Stop Shed sync before continuing.");
    throw e;
  }
  return () => db.close();
}
function digest(path: string) {
  const fd = openSync(path, "r");
  try {
    const hash = createHash("sha256"),
      buffer = Buffer.allocUnsafe(
        Math.min(1024 * 1024, Math.max(1, regular(path)!.size)),
      );
    for (;;) {
      const size = readSync(fd, buffer);
      if (!size) break;
      hash.update(buffer.subarray(0, size));
    }
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}
function openDatabase(path: string, source: boolean) {
  if (!regular(path)) throw Error("Missing Shed database.");
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (regular(path + suffix) && !source)
      throw Error("Unexpected SQLite sidecar in backup.");
  }
  if (!source) {
    const fd = openSync(path, "r");
    try {
      const journal = Buffer.alloc(2);
      if (
        readSync(fd, journal, 0, 2, 18) !== 2 ||
        journal[0] !== 1 ||
        journal[1] !== 1
      )
        throw Error(
          "Expected a standalone SQLite snapshot without a write-ahead log.",
        );
    } finally {
      closeSync(fd);
    }
  }
  const db = new Database(path, { readonly: true, strict: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    if (
      db.query<{ integrity_check: string }, []>("PRAGMA integrity_check").get()
        ?.integrity_check !== "ok"
    )
      throw Error("Database integrity check failed.");
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
function flush(path: string, folder = false) {
  if (folder && process.platform === "win32") return;
  const fd = openSync(path, folder ? "r" : "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function mark(dest: string, mode: string) {
  writeFileSync(join(dest, pending), mode, {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  flush(dest, true);
}
function complete(dest: string) {
  flush(join(dest, "files"), true);
  flush(dest, true);
  unlinkSync(join(dest, pending));
  flush(dest, true);
}
function copy(source: string, target: string) {
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  chmodSync(target, 0o600);
  flush(target);
}
type Mode = "backup" | "verify-backup" | "restore";
function scan(
  root: string,
  mode: Mode,
  dest?: string,
  empty: string[] = [],
  report?: string[],
) {
  const snapshot = mode === "backup";
  const databases: Record<string, string> = {};
  function inspect(name: string) {
    const file = join(root, name);
    const db = openDatabase(file, snapshot);
    try {
      db.query("SELECT seq FROM events LIMIT 1").get();
      if (dest) {
        const target = join(dest, name);
        if (snapshot) {
          db.query("VACUUM INTO ?").run(target);
          chmodSync(target, 0o600);
          flush(target);
        } else copy(file, target);
      }
      databases[name] = digest(join(dest ?? root, name));
      return db;
    } catch (e) {
      db.close();
      throw e;
    }
  }
  const db = inspect("shed.sqlite");
  try {
    const projects = db
      .query<{ id: string; name: string }, []>(
        "SELECT id,name FROM project ORDER BY rowid",
      )
      .all();
    if (!projects.length || !db.query("SELECT 1 FROM keys WHERE owner=1").get())
      throw Error("Missing server identity.");
    if (
      db
        .query(
          "SELECT 1 FROM project_files p LEFT JOIN files f ON p.id=f.id LEFT JOIN project r ON p.project_id=r.id WHERE f.id IS NULL OR r.id IS NULL LIMIT 1",
        )
        .get()
    )
      throw Error("The project file index is incomplete.");
    let unopened = 0;
    const missing: string[] = [];
    for (const [index, { id, name: title }] of projects.entries()) {
      if (!/^[a-f0-9-]{36}$/.test(id))
        throw Error("Invalid project identifier.");
      const name = id + ".sqlite";
      const history =
        index === 0
          ? db
          : regular(join(root, name))
            ? inspect(name)
            : undefined;
      try {
        const files = db
          .query<{ n: number }, [string]>(
            "SELECT count(*) AS n FROM project_files WHERE project_id=?",
          )
          .get(id)!.n;
        if (!history) {
          if (files) throw Error("Missing project database.");
          unopened++;
          if (snapshot && !empty.includes(id))
            missing.push(JSON.stringify(title) + " (" + id + ")");
        }
        if (report) {
          const label = printable(title).slice(0, 96);
          const count = history ? projectHistory(db, history, id) : 0;
          const events = history
            ? count +
              " event" +
              (count === 1 ? "" : "s") +
              ", " +
              files +
              " attachment" +
              (files === 1 ? "" : "s")
            : "no separate database";
          report.push("  " + label + " - " + events);
        }
      } finally {
        if (history && history !== db) history.close();
      }
    }
    if (missing.length)
      throw Error(
        "Missing project database: " +
          missing.join(", ") +
          ". If never opened, retry with a new backup folder and --empty=ID for each confirmed empty project.",
      );
    const settings = JSON.parse(
      db
        .query<{ settings: string }, []>(
          "SELECT settings FROM storage WHERE singleton=1",
        )
        .get()?.settings ?? "null",
    );
    if (!settings || !["local", "remote"].includes(settings.active))
      throw Error("Invalid storage settings.");
    if (settings.migration?.state === "copying")
      throw Error(
        "Complete or cancel the storage migration before backing up.",
      );
    let storageKey: string | undefined;
    if (settings.sealed) {
      const key = join(root, "storage.key");
      try {
        if (regular(key)?.size !== 32) throw Error();
        bucketSecrets(root, projects[0]!.id).open(
          settings.remote,
          settings.sealed,
        );
      } catch {
        throw Error("Restore the matching storage.key before continuing.");
      }
      if (dest) copy(key, join(dest, "storage.key"));
      storageKey = digest(key);
    }
    const files = snapshot
      ? realpathSync(join(root, "files"))
      : join(root, "files");
    directory(files);
    if (dest) mkdirSync(join(dest, "files"), { mode: 0o700 });
    let local = 0,
      bytes = 0,
      external = 0;
    for (const { id, size } of db
      .query<{ id: string; size: number }, []>(
        "SELECT id,size FROM files ORDER BY id",
      )
      .iterate()) {
      if (
        typeof id !== "string" ||
        !isFileId(id) ||
        !Number.isSafeInteger(size) ||
        size < 0 ||
        size > MAX_FILE
      )
        throw Error("Invalid file record.");
      const path = join(files, id);
      const stat = regular(path);
      if (
        settings.active === "remote" &&
        (!stat || (snapshot && (stat.size !== size || digest(path) !== id)))
      ) {
        if (stat)
          console.warn(
            "Skipped an invalid local cache file. Verify the bucket object: " +
              id,
          );
        external++;
        continue;
      }
      if (!stat || stat.size !== size)
        throw Error("Missing or incomplete attachment: " + id);
      const target = dest ? join(dest, "files", id) : path;
      if (dest) copy(path, target);
      if (digest(target) !== id)
        throw Error("Attachment checksum failed: " + id);
      local++;
      bytes += size;
      if (local % 1000 === 0)
        console.log(mode + ": checked " + local + " files");
    }
    if (!snapshot && readdirSync(files).length !== local)
      throw Error("Unexpected attachments in backup.");
    return {
      databases,
      projects: projects.length,
      unopened,
      storageKey,
      local,
      bytes,
      external,
      remote: settings.active === "remote",
    };
  } finally {
    db.close();
  }
}
function assertSame(expected: unknown, actual: unknown) {
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    throw Error("The backup inventory or checksum does not match.");
}
function verify(root: string, report: string[] = [], finishing = false) {
  const file = join(root, manifest);
  if (
    (regular(file)?.size ?? Infinity) > 4 * 1024 * 1024 ||
    (!finishing && regular(join(root, pending)))
  )
    throw Error("Missing or incomplete backup inventory.");
  const meta = JSON.parse(readFileSync(file, "utf8"));
  if (meta?.format !== 1) throw Error("Unsupported backup format.");
  const data = scan(root, "verify-backup", undefined, [], report);
  assertSame(meta.inventory, data);
  const expected = new Set([
    manifest,
    "files",
    ...Object.keys(data.databases),
    ...(data.storageKey ? ["storage.key"] : []),
  ]);
  if (finishing) expected.add(pending);
  if (readdirSync(root).some((entry) => !expected.has(entry)))
    throw Error("Unexpected file in backup.");
  return data;
}

function restoreTarget(source: string, data: string) {
  if (!lstatSync(data, { throwIfNoEntry: false })) {
    const parent = directory(dirname(data));
    rejectInside(source, parent);
    return;
  }
  const dest = directory(data);
  rejectInside(source, dest);
  if (readdirSync(dest).length)
    throw Error("Restore requires a new or empty data folder.");
  return dest;
}

export function maintenance(
  mode: Mode,
  folder: string,
  rootPath: string,
  empty: string[] = [],
) {
  const data = resolve(rootPath);
  const backup = resolve(folder);
  if (mode === "verify-backup") return verify(directory(backup));
  if (mode === "restore") {
    const source = directory(backup);
    const inventory = verify(source);
    if (!restoreTarget(source, data)) mkdirSync(data, { mode: 0o700 });
    const dest = restoreTarget(source, data)!;
    const release = lockData(dest);
    try {
      if (readdirSync(dest).some((file) => file !== lease))
        throw Error("Restore requires a new or empty data folder.");
      mark(dest, "restore");
      assertSame(inventory, scan(source, "restore", dest));
      assertSame(inventory, scan(dest, "verify-backup"));
      complete(dest);
      return inventory;
    } finally {
      release();
    }
  }
  const source = directory(realpathSync(data));
  rejectInside(source, directory(dirname(backup)));
  if (!regular(join(source, "shed.sqlite")))
    throw Error("No database found. Check SHED_DATA.");
  rejectInside(realpathSync(join(source, "files")), directory(dirname(backup)));
  const release = lockData(source);
  try {
    mkdirSync(backup, { mode: 0o700 });
    mark(backup, "backup");
    const inventory = scan(source, "backup", backup, empty);
    writeFileSync(
      join(backup, manifest),
      JSON.stringify({
        format: 1,
        version: APP_VERSION,
        created: new Date().toISOString(),
        inventory,
      }),
      { flag: "wx", mode: 0o600, flush: true },
    );
    const checked = verify(backup, [], true);
    complete(backup);
    return checked;
  } finally {
    release();
  }
}

function offlineReader(root: string, project: string) {
  const folder = directory(
    join(directory(join(directory(root), "shed")), project),
  );
  return async (id: string, size: number) => {
    const file = join(folder, id);
    if (regular(file)?.size !== size || digest(file) !== id)
      throw Error(
        "Missing or damaged object in bucket copy: shed/" + project + "/" + id,
      );
  };
}
async function checkRecovery(
  folder: string,
  target: string | undefined,
  source?: ObjectSource,
) {
  const root = directory(resolve(folder));
  const report: string[] = [];
  console.log("Checking backup without writing files...");
  const info = verify(root, report);
  console.log("Projects: " + info.projects);
  for (const project of report) console.log(project);
  console.log("Local files: " + info.local + " (" + info.bytes + " bytes).");
  if (target) {
    console.log(
      "Restore folder: " +
        printable(target) +
        (isAbsolute(target) ? "" : " (relative to current directory)"),
    );
    const existing = restoreTarget(root, resolve(target));
    console.log(existing ? "Folder is empty." : "New folder, parent exists.");
  }
  if (source && !info.remote)
    throw Error("This backup uses local storage. Remove the bucket option.");
  if (info.remote) {
    console.log(
      "S3/R2 active. Required objects: " +
        (info.local + info.external) +
        ". Missing from local backup: " +
        info.external +
        ".",
    );
    if (source) {
      const db = openDatabase(join(root, "shed.sqlite"), false);
      try {
        await checkObjects(db, source, offlineReader);
      } finally {
        db.close();
      }
    } else {
      const warning =
        "Bucket not checked. Use --objects DIR for a copy or --check-remote for downloads.";
      if (target && info.local + info.external > 0) throw Error(warning);
      console.warn(warning);
    }
  }
  if (info.unopened)
    console.warn("Confirm projects without a database were never opened.");
  if (target)
    console.log(
      "Dry run passed. No files restored.\nCheck free space, permissions and runtime credentials before restoring.",
    );
  else console.log("Backup files verified. No changes made.");
}
export async function backupCommand(args: string[], path: string) {
  const [mode, folder, ...extra] = args;
  if (mode === "--help") {
    console.log(
      [
        "shed-sync [--version | backup DIR | verify-backup DIR | restore DIR]",
        "  verify-backup DIR              Check a snapshot offline.",
        "  restore DIR --dry-run          Also check the empty SHED_DATA destination.",
        "  For either check, optionally add one bucket check:",
        "    --objects DIR                Read an offline copy containing shed/.",
        "    --check-remote               Download all objects using SHED_* credentials.",
        "  backup DIR [--empty=ID]        Save a stopped server to a new folder.",
        "  restore DIR                    Copy files into an unused SHED_DATA folder.",
        "Stop sync before backup or restore. Keep backups private.",
      ].join("\n"),
    );
    return;
  }
  const usage = () =>
    Error("Use shed-sync --help for backup and restore commands.");
  if (!folder || folder.startsWith("-") || !folder.trim()) throw usage();
  const dry = mode === "restore" && extra[0] === "--dry-run";
  if (mode === "verify-backup" || dry) {
    const flags = dry ? extra.slice(1) : extra;
    let source: ObjectSource | undefined;
    if (flags.length === 1 && flags[0] === "--check-remote")
      source = { remote: true };
    else if (
      flags.length === 2 &&
      flags[0] === "--objects" &&
      flags[1]?.trim() &&
      !flags[1].startsWith("-")
    )
      source = { directory: flags[1] };
    else if (flags.length) throw usage();
    await checkRecovery(folder, dry ? path : undefined, source);
    return;
  }
  if (
    (mode !== "backup" && mode !== "restore") ||
    extra.some((s) => mode !== "backup" || !/^--empty=[a-f0-9-]{36}$/.test(s))
  )
    throw usage();
  console.log(
    mode === "backup"
      ? "Checking databases and copying attachments..."
      : "Checking backup files...",
  );
  const info = maintenance(
    mode,
    folder,
    path,
    extra.map((s) => s.slice(8)),
  );
  console.log(
    mode +
      " complete. Projects: " +
      info.projects +
      ". Local files: " +
      info.local +
      " (" +
      info.bytes +
      " bytes).",
  );
  if (info.unopened)
    console.warn(
      "Projects without separate databases: " +
        info.unopened +
        ". Confirm these have never been opened.",
    );
  if (info.remote)
    console.warn(
      "Remote storage active. S3/R2 objects and environment credentials must be backed up separately. Files only in bucket: " +
        info.external +
        ".",
    );
  console.log(
    "Keep this backup private and encrypted. Store owner keys separately.",
  );
}
