import { Zip, ZipPassThrough } from "fflate";
import { openPromise, parseExtraFields } from "yauzl";
import { open, lstat, readdir, realpath } from "node:fs/promises";
import { closeSync, openSync, writeSync, statfsSync } from "node:fs";
import { join, basename, relative } from "node:path";
import { uploadBuild } from "./client";

import { outputPath } from "./runner-api";
function checkName(names: Set<string>, path: string) {
  const name = outputPath(path).normalize("NFC").toLowerCase();
  if (names.has(name))
    throw Error(
      "Duplicate filename in build. Use distinct names even on case-insensitive systems.",
    );
  names.add(name);
}
async function checkZip(path: string, signal: AbortSignal) {
  const file = await openPromise(path, {
    strictFileNames: true,
    autoClose: false,
  });
  try {
    const names = new Set<string>();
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
    await checkZip(join(root, path), signal);
    const current = await inspect(root, path);
    if (
      current.ino !== info.ino ||
      current.dev !== info.dev ||
      current.size !== info.size ||
      current.mtimeMs !== info.mtimeMs
    )
      throw Error("Build archive changed during inspection.");
    return join(root, path);
  }
  const names = new Set<string>();
  let count = 0,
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
        try {
          checkName(names, dir + file);
        } catch (e) {
          throw Error("Unsupported filename in build output. " + String(e));
        }
        const name = dir + file;
        const item = await inspect(root, path + "/" + name);
        if (item.isDirectory()) {
          await walk(name + "/");
          continue;
        }
        if (++count >= 65535 || item.size >= 0xffffffff)
          throw Error(
            "Build folder is too large. Supply a ZIP up to 8 GiB instead.",
          );
        const entry = new ZipPassThrough(name);
        const { bavail, bsize } = statfsSync(root);
        if (bavail * bsize < item.size + 32 * 1024 * 1024)
          throw Error(
            "Not enough disk space on the runner to package the build.",
          );
        entry.os = 3;
        entry.attrs = (item.mode & 0o100777) << 16;
        const handle = await open(join(root, path, name), "r");
        try {
          const current = await handle.stat();
          if (
            current.dev !== item.dev ||
            current.ino !== item.ino ||
            current.nlink !== 1 ||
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
          if (received !== item.size)
            throw Error("Build output changed during packaging.");
          entry.push(new Uint8Array(), true);
        } finally {
          await handle.close();
        }
      }
    }
    await walk("");
    if (!count) throw Error("Build output folder is empty.");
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
  note: (text: string) => void,
) {
  const zip = Bun.file(file);
  let previous = -5;
  return uploadBuild(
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
        note("Uploading build: " + percent + "%");
        previous = percent;
      }
    },
    (attempt) => note("Retrying build upload (" + attempt + " of 9)"),
  );
}
