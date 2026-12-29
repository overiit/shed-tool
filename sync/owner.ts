import type { Database } from "bun:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const hash = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const pendingName =
  /^owner\.key\.[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp$/;
const files = { link: linkSync, remove: unlinkSync };

export function stageOwner(path: string) {
  const token = randomBytes(32).toString("hex");
  const file = openSync(path, "wx", 0o600);
  try {
    writeFileSync(file, token);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  return hash(token);
}

function flushFolder(root: string) {
  if (process.platform === "win32") return;
  const dir = openSync(root, "r");
  try {
    fsyncSync(dir);
  } catch (e) {
    if (
      !["EINVAL", "ENOTSUP", "ENOSYS"].includes(
        (e as NodeJS.ErrnoException).code || "",
      )
    )
      throw e;
  } finally {
    closeSync(dir);
  }
}

export function setupOwner(
  db: Database,
  root: string,
  supplied?: string,
  io = files,
) {
  const path = join(root, "owner.key");
  const owner = db
    .query<{ digest: string }, []>("SELECT digest FROM keys WHERE owner=1")
    .get()?.digest;
  const cleanup = (pending: string) => {
    try {
      io.remove(pending);
    } catch {}
  };
  const publish = (pending: string, digest?: string) => {
    try {
      io.link(pending, path);
    } catch (e) {
      if (digest) {
        db.query("DELETE FROM keys WHERE id='owner' AND digest=?").run(digest);
        cleanup(pending);
      }
      throw e;
    }
    flushFolder(root);
    cleanup(pending);
  };
  try {
    if (supplied) {
      db.query(
        "INSERT INTO keys VALUES('owner','Owner',?,1) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest",
      ).run(hash(supplied));
    }
    let recovered = false;
    for (const name of readdirSync(root)) {
      if (!pendingName.test(name)) continue;
      const pending = join(root, name);
      const info = lstatSync(pending, { throwIfNoEntry: false });
      if (!info?.isFile() || info.size > 64) continue;
      const final = lstatSync(path, { throwIfNoEntry: false });
      if (
        final?.isFile() &&
        final.dev === info.dev &&
        final.ino === info.ino &&
        info.nlink > 1
      ) {
        cleanup(pending);
        continue;
      }
      if (
        !supplied &&
        owner &&
        info.size === 64 &&
        hash(readFileSync(pending)) === owner
      ) {
        if (final) continue;
        if (
          info.nlink !== 1 ||
          (process.platform !== "win32" && info.mode & 0o077)
        )
          throw Object.assign(Error(), { code: "EPERM" });
        publish(pending);
        recovered = true;
      } else cleanup(pending);
    }
    if (owner || supplied) return recovered;
    if (lstatSync(path, { throwIfNoEntry: false }))
      throw Object.assign(Error(), { code: "EEXIST" });
    const pending = path + "." + randomUUID() + ".tmp";
    const digest = stageOwner(pending);
    flushFolder(root);
    db.query("INSERT INTO keys VALUES('owner','Owner',?,1)").run(digest);
    publish(pending, digest);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    const label =
      code && /^[A-Z0-9_]{2,40}$/.test(code) ? " (" + code + ")" : "";
    throw Error(
      supplied
        ? "Cannot set the server owner key" +
            label +
            ". Check write access and use a unique secret."
        : "Cannot install the private owner.key" +
            label +
            ". No existing key was replaced. Check the data folder for an existing key, write access and hard link support, or set a private SHED_OWNER_KEY and restart.",
    );
  }
}
