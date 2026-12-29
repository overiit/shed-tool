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

const manifest = "shed-backup.json",
  pending = ".shed-incomplete",
  lease = ".shed-lease.sqlite";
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
function scan(root: string, mode: Mode, dest?: string, empty: string[] = []) {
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
      if (index === 0) continue;
      const name = id + ".sqlite";
      if (regular(join(root, name))) inspect(name).close();
      else if (
        db.query("SELECT 1 FROM project_files WHERE project_id=?").get(id)
      )
        throw Error("Missing project database.");
      else {
        unopened++;
        if (snapshot && !empty.includes(id))
          missing.push(JSON.stringify(title) + " (" + id + ")");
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
function verify(root: string) {
  const file = join(root, manifest);
  if (
    (regular(file)?.size ?? Infinity) > 4 * 1024 * 1024 ||
    regular(join(root, pending))
  )
    throw Error("Missing or incomplete backup inventory.");
  const meta = JSON.parse(readFileSync(file, "utf8"));
  if (meta?.format !== 1) throw Error("Unsupported backup format.");
  const data = scan(root, "verify-backup");
  assertSame(meta.inventory, data);
  const expected = new Set([
    manifest,
    "files",
    ...Object.keys(data.databases),
    ...(data.storageKey ? ["storage.key"] : []),
  ]);
  if (readdirSync(root).some((entry) => !expected.has(entry)))
    throw Error("Unexpected file in backup.");
  return data;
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
    if (!lstatSync(data, { throwIfNoEntry: false })) {
      rejectInside(source, directory(dirname(data)));
      mkdirSync(data, { mode: 0o700 });
    }
    const dest = directory(data);
    rejectInside(source, dest);
    if (readdirSync(dest).some((file) => file !== lease))
      throw Error("Restore requires a new or empty data folder.");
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
    complete(backup);
    return verify(backup);
  } finally {
    release();
  }
}
export function backupCommand(args: string[], path: string) {
  const [mode, folder, ...extra] = args;
  if (mode === "--help") {
    console.log(
      "shed-sync [--version | backup DIR | verify-backup DIR | restore DIR]\nStop sync first. SHED_DATA is the source for backup or the empty destination for restore. Keep backups private.",
    );
    return;
  }
  if (
    extra.some(
      (s) => mode !== "backup" || !/^--empty=[a-f0-9-]{36}$/.test(s),
    ) ||
    !folder ||
    folder.startsWith("-") ||
    (mode !== "backup" && mode !== "verify-backup" && mode !== "restore")
  )
    throw Error("Use shed-sync --help for backup and restore commands.");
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
