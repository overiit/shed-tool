export { slug } from "./slug";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { Attachment } from "./media";
export type Tree = {
  path: string;
  branch: string;
  head: string;
  bare: boolean;
  locked: boolean;
  prunable?: boolean;
};
export type Repo = {
  root: string;
  branch: string;
  head: string;
  upstream: string;
  remote: string;
  ahead: number;
  behind: number;
  changes: {
    path: string;
    oldPath: string | null;
    conflict?: boolean;
    index: string;
    work: string;
  }[];
  worktrees: Tree[];
  branches: {
    name: string;
    head: string;
    remote: boolean;
    primary?: boolean;
  }[];
  operation: string | null;
  checkpoints: { id: string; message: string; time: number }[];
  stashes: { id: string; message: string }[];
};
export type Commit = {
  id: string;
  message: string;
  refs: string;
  author: string;
  parents: string[];
  time: number;
};
export function primaryBranch(repo: Repo) {
  if (repo.worktrees[0]?.bare) return "";
  return (
    repo.branches.find((b) => b.primary)?.name ||
    repo.worktrees.find((t) => !t.bare && !t.prunable)?.branch ||
    ""
  );
}
export function call<T = any>(
  service: string,
  root: string,
  op: string,
  args: object = {},
): Promise<T> {
  return invoke("request", { service, root, op, args });
}
export function git<T = any>(
  root: string,
  op: string,
  args: object = {},
): Promise<T> {
  return call("git", root, op, args);
}
export const leaf = (path: string) => path.split(/[/\\]/).pop() || path;
export function binary(data: string) {
  if (typeof Uint8Array.fromBase64 === "function")
    return Uint8Array.fromBase64(data);
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}
export function asset(root: string, path: string): Attachment {
  return {
    name: leaf(path),
    source: path,
    url: convertFileSrc(root + "/" + path),
  };
}
export async function readAttachment(a: Attachment, signal?: AbortSignal) {
  if (a.file) return a.file;
  const res = await fetch(a.url, { signal });
  if (!res.ok) throw Error(a.name + " is unavailable");
  return res.blob();
}

const MiB = 1024 * 1024;
const chunkSize = MiB / 4;
const fileLimit = 128 * MiB;
const staged = new WeakMap<
  File | Attachment,
  { root: string; id: string; size: number }
>();
type ContextFile = Pick<Attachment, "name" | "mark" | "folder"> & {
  path?: string;
  data?: string;
  staged?: string;
  unavailable?: boolean;
};

export function chunkData(blob: Blob, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const reader = new FileReader();
    const cancel = () => reader.abort();
    signal.addEventListener("abort", cancel, { once: true });
    reader.onloadend = () => {
      signal.removeEventListener("abort", cancel);
      if (typeof reader.result === "string")
        resolve(reader.result.slice(reader.result.indexOf(",") + 1));
      else
        reject(
          reader.error || signal.reason || Error("Unable to read attachment"),
        );
    };
    reader.readAsDataURL(blob);
  });
}

export class AgentFiles {
  private readonly root: string;
  private readonly signal: AbortSignal;
  private bytes = 0;
  private count = 0;
  skipped = 0;

  constructor(
    root: string,
    signal: AbortSignal,
    private readonly remote = false,
  ) {
    this.root = root;
    this.signal = signal;
  }

  private reserve(size: number) {
    if (size > fileLimit)
      throw Error(
        "Device uploads are limited to 128 MiB. Reference a file in the workspace instead.",
      );
    if (this.count >= 128 || this.bytes + size > 256 * MiB)
      throw Error(
        "Send up to 128 uploads or 256 MiB per turn. Reference larger files in the workspace.",
      );
    this.bytes += size;
    this.count++;
  }

  private async upload(a: Attachment) {
    const key = a.file || a;
    const saved = staged.get(key);
    const { root, signal } = this;
    if (
      saved?.root === root &&
      (await call<boolean>("agent", root, "staged", { id: saved.id }))
    ) {
      this.reserve(saved.size);
      return saved.id;
    }
    signal.throwIfAborted();
    if (!a.file && a.url.length > Math.ceil(fileLimit / 3) * 4 + 1024)
      throw Error("Device upload exceeds 128 MiB.");
    const blob = await readAttachment(a, signal);
    const size = blob.size;
    this.reserve(size);
    const id = crypto.randomUUID();
    try {
      let offset = 0;
      do {
        const part = blob.slice(offset, offset + chunkSize);
        const data = await chunkData(part, signal);
        signal.throwIfAborted();
        await call("agent", root, "stage", { id, size, offset, data });
        offset += part.size;
      } while (offset < size);
      signal.throwIfAborted();
      staged.set(key, { root, id, size });
      return id;
    } catch (error) {
      await call("agent", root, "unstage", { id }).catch(() => {});
      throw error;
    }
  }

  async prepare(items: Attachment[], required = false): Promise<ContextFile[]> {
    const files: ContextFile[] = [];
    for (const a of items) {
      if (this.signal.aborted) break;
      const file: ContextFile = {
        name: a.file && a.source ? a.source : a.name,
        mark: a.mark,
        folder: a.folder,
      };
      try {
        if (a.file || (!a.folder && a.url.startsWith("data:"))) {
          if (this.remote) {
            const blob = await readAttachment(a, this.signal);
            if (this.bytes + blob.size > 12 * MiB)
              throw Error(
                "Runner attachments are limited to 12 MiB. Add large assets to Git first.",
              );
            this.reserve(blob.size);
            file.data = await chunkData(blob, this.signal);
          } else file.staged = await this.upload(a);
        } else file.path = a.source;
      } catch (error) {
        if (this.signal.aborted) break;
        if (required)
          throw Error(
            a.name +
              ": " +
              (error instanceof Error ? error.message : String(error)),
          );
        file.unavailable = true;
        this.skipped++;
      }
      files.push(file);
    }
    return files;
  }
}
