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
const files = {
  link: linkSync,
  remove: unlinkSync,
  flush: flushFolder,
  list: (root: string) => readdirSync(root),
};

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
  overrides: Partial<typeof files> = {},
) {
  const io = { ...files, ...overrides };
  const path = join(root, "owner.key");
  const owner = db
    .query<{ digest: string }, []>("SELECT digest FROM keys WHERE owner=1")
    .get()?.digest;
  const cleanup = (pending: string) => {
    try {
      io.remove(pending);
    } catch {}
  };
  let linked = false;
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
    linked = true;
    io.flush(root);
    cleanup(pending);
  };
  try {
    if (supplied) {
      db.query(
        "INSERT INTO keys VALUES('owner','Owner',?,1) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest",
      ).run(hash(supplied));
      return false;
    }
    let recovered = false;
    let unmatched = false;
    for (const name of io.list(root)) {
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
      if (info.size < 64) {
        cleanup(pending);
        continue;
      }
      if (
        info.nlink !== 1 ||
        (process.platform !== "win32" && info.mode & 0o077)
      ) {
        console.warn(
          "A staged owner key was kept but cannot be installed. Check for extra hard links and restrict permissions to the server account before restarting.",
        );
        continue;
      }
      let candidate;
      try {
        candidate = hash(readFileSync(pending));
      } catch {
        console.warn(
          "A staged owner key could not be read. Check file permissions before restarting.",
        );
        continue;
      }
      if (!owner || candidate !== owner) {
        unmatched = true;
        continue;
      }
      if (final) {
        console.warn(
          "A staged key matches the database but owner.key is already present. Stop the server, check the volume, move the conflicting owner.key to a private backup and restart.",
        );
        continue;
      }
      publish(pending);
      recovered = true;
    }
    if (unmatched)
      console.warn(
        "Unmatched staged owner keys were preserved. Check the original database and volume before rotating keys.",
      );
    if (owner) return recovered;
    if (lstatSync(path, { throwIfNoEntry: false }))
      throw Object.assign(Error(), { code: "EEXIST" });
    const pending = path + "." + randomUUID() + ".tmp";
    const digest = stageOwner(pending);
    io.flush(root);
    db.query("INSERT INTO keys VALUES('owner','Owner',?,1)").run(digest);
    publish(pending, digest);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    const label =
      code && /^[A-Z0-9_]{2,40}$/.test(code) ? " (" + code + ")" : "";
    if (linked)
      throw Error(
        "Installed owner.key but could not flush the data folder" +
          label +
          ". Restart with the same data folder before changing credentials.",
      );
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
