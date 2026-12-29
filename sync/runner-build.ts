import { Zip, ZipPassThrough } from "fflate";
import { openPromise, parseExtraFields } from "yauzl";
import { open, lstat, readdir, realpath, unlink } from "node:fs/promises";
import { closeSync, openSync, writeSync, statfsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, basename, relative, resolve } from "node:path";
import { uploadBuild } from "./client";

import { outputPath } from "./runner-api";
type Names = Map<
  string,
  { name: string; directory: boolean; explicit: boolean }
>;
function checkName(names: Names, path: string, directory: boolean) {
  try {
    const components = outputPath(path).split("/");
    let name = "";
    for (const [i, part] of components.entries()) {
      name += (i ? "/" : "") + part;
      const key = name.normalize("NFC").toLowerCase();
      const prev = names.get(key);
      const explicit = i === components.length - 1;
      const folder = !explicit || directory;
      if (
        prev &&
        (prev.directory !== folder ||
          prev.name !== name ||
          (prev.explicit && explicit))
      )
        throw Error("Duplicate or incompatible filename.");
      if (!prev || explicit)
        names.set(key, { name, directory: folder, explicit });
    }
  } catch (e) {
    const display = path.replace(/[^\x20-\x7e]/g, "?").slice(0, 200);
    throw Error("Build entry " + display + ": " + String(e));
  }
}
async function checkZip(path: string, signal: AbortSignal) {
  const file = await openPromise(path, {
    strictFileNames: true,
    autoClose: false,
  });
  try {
    const names: Names = new Map();
    let total = 0,
      files = 0;
    if (file.entryCount > 65535)
      throw Error("A build ZIP can include at most 65,535 entries.");
    for await (const entry of file.eachEntry()) {
      signal.throwIfAborted();
      const directory = entry.fileName.endsWith("/");
      checkName(
        names,
        directory ? entry.fileName.slice(0, -1) : entry.fileName,
        directory,
      );
      const mode = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (
        (mode && mode !== (directory ? 0x4000 : 0x8000)) ||
        entry.isEncrypted() ||
        ![0, 8].includes(entry.compressionMethod)
      )
        throw Error(
          "Build ZIPs need plain files and folders without links or encryption. Use Store or Deflate.",
        );
      const local = await file.readLocalFileHeaderPromise(entry);
      if (
        !local.fileName.equals(entry.fileNameRaw) ||
        local.generalPurposeBitFlag !== entry.generalPurposeBitFlag ||
        local.compressionMethod !== entry.compressionMethod ||
        [...entry.extraFields, ...parseExtraFields(local.extraField)].some(
          (field) => field.id === 0x7075,
        )
      )
        throw Error(
          "Ambiguous ZIP entry. Rebuild the archive with UTF-8 filenames.",
        );
      total += entry.uncompressedSize;
      if (!Number.isSafeInteger(total) || total > 8 * 1024 ** 3)
        throw Error("Unpacked build exceeds 8 GiB.");
      if (!directory) files++;
    }
    if (!files) throw Error("Build ZIP has no files.");
  } finally {
    file.close();
  }
}
export async function freshOutput(root: string, path: string) {
  let dir = root;
  for (const part of outputPath(path).split("/")) {
    dir = join(dir, part);
    const info = await lstat(dir).catch((e) => {
      if (e.code === "ENOENT") return;
      throw e;
    });
    if (!info) return;
    if (info.isSymbolicLink() || !info.isDirectory())
      throw Error("Choose a new build folder or ZIP without links.");
  }
  throw Error(
    "Build output already exists. Choose a new ignored folder or ZIP.",
  );
}
async function inspect(root: string, path: string) {
  const file = join(root, path);
  const info = await lstat(file).catch(() => {
    throw Error("Build output missing. Check the command and output path.");
  });
  if (
    info.isSymbolicLink() ||
    (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) ||
    relative(file, await realpath(file)) !== ""
  )
    throw Error(
      "Builds must contain only regular files and folders without links. Check " +
        path +
        ".",
    );
  return info;
}
export function macFreeBytes(output: string) {
  const match = output.trimEnd().split("\n").at(-1)?.match(
    /^.+?\s+\d+\s+\d+\s+(\d+)\s+\d+%\s+/,
  );
  if (!match) return;
  const bytes = Number(match[1]) * 1024;
  if (Number.isSafeInteger(bytes)) return bytes;
}

function archiveSpace(target: string, required: number) {
  const { bavail, bsize } = statfsSync(target);
  const available = bavail * bsize;
  if (process.platform !== "darwin" || available >= required) return available;
  try {
    const report = execFileSync("/bin/df", ["-Pk", resolve(target)], {
      encoding: "utf8",
      env: { LC_ALL: "C" },
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return macFreeBytes(report) ?? available;
  } catch {
    return available;
  }
}

export async function archiveOutput(
  root: string,
  path: string,
  target: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  root = await realpath(root);
  path = outputPath(path);
  const info = await inspect(root, path);
  if (info.isFile()) {
    if (!/\.zip$/i.test(path))
      throw Error("Select the folder containing the build, or a ZIP file.");
    if (info.size > 8 * 1024 ** 3)
      throw Error("Choose a ZIP archive up to 8 GiB.");
    const input = await open(join(root, path), "r");
    try {
      const current = await input.stat();
      if (
        current.ino !== info.ino ||
        current.dev !== info.dev ||
        current.nlink !== 1 ||
        current.size !== info.size
      )
        throw Error("Build archive changed during inspection.");
      const snapshot = await open(target, "wx", 0o600);
      try {
        try {
          let size = 0;
          for await (const chunk of input.createReadStream({
            autoClose: false,
            highWaterMark: 262144,
          })) {
            signal.throwIfAborted();
            size += chunk.length;
            if (size > info.size)
              throw Error("Build archive changed during inspection.");
            await snapshot.writeFile(chunk);
          }
          if (size !== info.size)
            throw Error("Build archive changed during inspection.");
        } finally {
          await snapshot.close();
        }
        await checkZip(target, signal);
        return target;
      } catch (e) {
        await unlink(target).catch(() => {});
        throw e;
      }
    } finally {
      await input.close();
    }
  }
  const names: Names = new Map();
  const contents: {
    name: string;
    item: Awaited<ReturnType<typeof inspect>>;
  }[] = [];
  let required = 0,
    total = 0;
  const zipFile = openSync(target, "wx", 0o600);
  try {
    const archive = new Zip((error, chunk) => {
      if (error) throw error;
      total += chunk.byteLength;
      if (total >= 0xffffffff)
        throw Error(
          "Build folder exceeds 4 GiB. Supply a ZIP up to 8 GiB instead.",
        );
      let written = 0;
      while (written < chunk.length) {
        const size = writeSync(zipFile, chunk, written, chunk.length - written);
        if (!size) throw Error("Unable to write build archive.");
        written += size;
      }
    });
    async function walk(dir: string) {
      const files = await readdir(join(root, path, dir));
      for (const file of files.sort()) {
        signal.throwIfAborted();
        if (file.includes("\\") || file.includes("/"))
          throw Error("Unsupported filename in build output.");
        if (
          file === ".DS_Store" ||
          file === "Thumbs.db" ||
          file === "__MACOSX" ||
          file.startsWith("._")
        )
          continue;
        const name = dir + file;
        const item = await inspect(root, path + "/" + name);
        checkName(names, name, item.isDirectory());
        if (item.isDirectory()) {
          await walk(name + "/");
          continue;
        }
        required += item.size + 92 + Buffer.byteLength(name) * 2;
        if (contents.length >= 65534 || required >= 0xffffffff)
          throw Error(
            "Build folder is too large. Supply a ZIP up to 8 GiB instead.",
          );
        contents.push({ name, item });
      }
    }
    await walk("");
    if (!contents.length) throw Error("Build output folder is empty.");
    const minimum = required + 32 * 1024 * 1024;
    if (archiveSpace(target, minimum) < minimum)
      throw Error("Not enough disk space on the runner to package the build.");
    contents.sort((a, b) => b.item.size - a.item.size);
    for (const { name, item } of contents) {
      signal.throwIfAborted();
      const entry = new ZipPassThrough(name);
      entry.mtime = new Date(2000, 0, 1);
      entry.os = 3;
      entry.attrs = (item.mode & 0o100777) << 16;
      const handle = await open(join(root, path, name), "r");
      try {
        const current = await handle.stat();
        if (
          current.dev !== item.dev ||
          current.ino !== item.ino ||
          current.nlink !== 1 ||
          current.mtimeMs !== item.mtimeMs ||
          current.size !== item.size
        )
          throw Error("Build output changed during packaging.");
        archive.add(entry);
        let received = 0;
        for await (const chunk of handle.createReadStream({
          autoClose: false,
          highWaterMark: 262144,
        })) {
          signal.throwIfAborted();
          received += chunk.length;
          entry.push(chunk);
        }
        if (
          received !== item.size ||
          (await handle.stat()).mtimeMs !== item.mtimeMs
        )
          throw Error("Build output changed during packaging.");
        entry.push(new Uint8Array(), true);
      } finally {
        await handle.close();
      }
    }
    archive.end();
  } finally {
    closeSync(zipFile);
  }
  return target;
}

export async function sendBuild(
  file: string,
  config: { url: string; key: string },
  job: string,
  signal: AbortSignal,
  note: (text: string, percent?: number) => void,
  reuse = false,
) {
  const zip = Bun.file(file);
  let previous = -5;
  let saved = 0;
  const uploaded = await uploadBuild(
    {
      name: basename(file),
      size: zip.size,
      slice: (start, end) => zip.slice(start, end),
    },
    config.url + "/v1/runners/parts/" + encodeURIComponent(job) + "/",
    config.key,
    signal,
    (percent) => {
      if (percent === 100 || percent >= previous + 5) {
        note("Uploading build: " + percent + "%", percent);
        previous = percent;
      }
    },
    (attempt) => note("Retrying build upload (" + attempt + " of 9)"),
    reuse
      ? (bytes) => {
          saved += bytes;
        }
      : undefined,
  );
  if (saved)
    note(
      "Reused " +
        (saved / 1048576).toFixed(2) +
        " MiB from your previous build.",
    );
  return uploaded;
}
