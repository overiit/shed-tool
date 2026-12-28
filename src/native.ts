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
  branches: { name: string; head: string; remote: boolean }[];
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
export function asset(root: string, path: string): Attachment {
  return {
    name: leaf(path),
    source: path,
    url: convertFileSrc(root + "/" + path),
  };
}
export function slug(title: string, branches: string[]) {
  const stem =
    title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\u0300-\u036f]/gu, "")
      .replace(/[^\p{L}\d]+/gu, "-")
      .slice(0, 64)
      .replace(/^-+|-+$/g, "") || "workspace";
  let name = stem;
  for (
    let n = 2;
    branches.some(
      (s) => s.toLowerCase() === name || s.toLowerCase().startsWith(name + "/"),
    );
    n++
  )
    name = stem + "-" + n;
  return name;
}
export function encode(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
export async function readAttachment(a: Attachment) {
  if (a.file) return a.file;
  const res = await fetch(a.url);
  if (!res.ok) throw Error(a.name + " is unavailable");
  return res.blob();
}
export async function contextFile(a: Attachment) {
  const external = a.file || (a.url.startsWith("data:") && !a.folder);
  return {
    name: a.name,
    mark: a.mark,
    folder: a.folder,
    path: external ? undefined : a.source,
    data: external ? await encode(await readAttachment(a)) : undefined,
  };
}
