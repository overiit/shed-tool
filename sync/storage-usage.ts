import type { Database } from "bun:sqlite";
import { lstat, opendir, statfs } from "node:fs/promises";
import { join } from "node:path";
import { isFileId } from "./protocol";
import { bounded } from "./storage";
import type { Capacity, StorageUsage, Breakdown, Volume } from "./storage-api";

async function volume(path: string): Promise<Volume | null> {
  try {
    const { bavail, blocks, bsize } = await statfs(path);
    const total = blocks * bsize;
    const free = bavail * bsize;
    return total > 0 && free >= 0 && free <= total && Number.isFinite(total)
      ? { total, free }
      : null;
  } catch {
    return null;
  }
}

async function capacity(root: string, files: string): Promise<Capacity> {
  const local = await lstat(files).catch(() => undefined);
  const primary = await lstat(root).catch(() => undefined);
  const database = await volume(root);
  if (!local?.isDirectory()) return { database, files: null };
  return primary?.dev === local.dev
    ? { database }
    : { database, files: await volume(files) };
}

async function directoryBytes(
  path: string,
  match: (name: string) => boolean,
  active: () => boolean,
) {
  try {
    if (!(await lstat(path)).isDirectory()) return null;
    let bytes = 0;
    let seen = 0;
    const batch: string[] = [];
    async function sum() {
      const entries = await Promise.all(
        batch.splice(0).map((name) =>
          lstat(join(path, name)).catch((error) => {
            if (error.code !== "ENOENT") throw error;
            return null;
          }),
        ),
      );
      for (const entry of entries) {
        if (!entry) continue;
        if (!entry.isFile()) throw Error();
        bytes += entry.size;
      }
    }
    for await (const entry of await opendir(path)) {
      if (++seen > 100000 || !active()) return null;
      if (!match(entry.name)) continue;
      batch.push(entry.name);
      if (batch.length === 16) await sum();
    }
    if (!active()) return null;
    await sum();
    return bytes;
  } catch {
    return null;
  }
}

type Indexed = { id: string; size: number; attachment: number; build: number };
export function storageReport(db: Database, root: string) {
  const files = join(root, "files");
  const page = db.query<Indexed, [string]>(`SELECT id,size,
    EXISTS(SELECT 1 FROM project_files p WHERE p.id=f.id) AS attachment,
    EXISTS(SELECT 1 FROM build_parts b WHERE b.id=f.id) AS build
    FROM files f WHERE id>? ORDER BY id LIMIT 256`);
  let stopped = false;
  async function inventory(active: () => boolean) {
    const sizes: Breakdown = { attachments: 0, builds: 0, shared: 0, other: 0 };
    let after = "";
    while (active()) {
      const rows = page.all(after);
      for (const row of rows) {
        const category = row.attachment
          ? row.build
            ? "shared"
            : "attachments"
          : row.build
            ? "builds"
            : "other";
        sizes[category] += row.size;
        after = row.id;
      }
      if (rows.length < 256) return sizes;
      await Bun.sleep(1);
    }
    return null;
  }
  async function scan(): Promise<StorageUsage> {
    const until = performance.now() + 5000;
    const active = () => !stopped && performance.now() < until;
    const [objects, databases, indexed] = await Promise.all([
      directoryBytes(files, isFileId, active),
      directoryBytes(
        root,
        (name) =>
          /^(?:shed|[a-f0-9-]{36})\.sqlite(?:-(?:wal|shm|journal))?$/.test(
            name,
          ),
        active,
      ),
      inventory(active).catch(() => null),
    ]);
    return { objects, databases, indexed, checked: Date.now() };
  }
  let pending: Promise<StorageUsage> | undefined;
  let checking: Promise<Capacity> | undefined;
  return {
    capacity() {
      checking ??= capacity(root, files).finally(() => {
        checking = undefined;
      });
      return bounded(checking, 1).catch(() => ({ database: null }));
    },
    usage() {
      pending ??= scan().finally(() => {
        pending = undefined;
      });
      return bounded(pending, 6);
    },
    async close() {
      stopped = true;
      if (pending) await bounded(pending, 1).catch(() => {});
    },
  };
}
