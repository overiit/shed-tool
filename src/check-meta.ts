import type { Entry } from "./state";

export const checkTypes = ["test", "build"] as const;
export type CheckKind = (typeof checkTypes)[number];
export type Revision = {
  stamp: string;
  branch: string;
  head: string;
  dirty: number;
};
export type CheckInput = { signature: string; revision?: Revision };
export type Result = CheckInput & { id: string; time: number; code: number };
export type History = Partial<Record<CheckKind, Result>>;

const prefix = (project: string) =>
  "shed.checks.v1." + JSON.stringify(project) + ":";
const key = (project: string, root: string, kind: CheckKind) =>
  prefix(project) + JSON.stringify([root, kind]);

export function forgetChecks(project: string, root?: string) {
  if (root)
    for (const kind of checkTypes)
      localStorage.removeItem(key(project, root, kind));
  else
    for (const name of Object.keys(localStorage))
      if (name.startsWith(prefix(project))) localStorage.removeItem(name);
}
export function historyFor(project: string, root: string) {
  const results: History = {};
  for (const kind of checkTypes) {
    try {
      const data = JSON.parse(
        localStorage.getItem(key(project, root, kind)) || "null",
      );
      if (
        data &&
        typeof data.id === "string" &&
        Number.isInteger(data.code) &&
        Number.isFinite(data.time) &&
        typeof data.signature === "string" &&
        (!data.revision ||
          (typeof data.revision.stamp === "string" &&
            typeof data.revision.head === "string" &&
            typeof data.revision.branch === "string" &&
            Number.isInteger(data.revision.dirty)))
      )
        results[kind] = data;
    } catch {}
  }
  return results;
}
export function recordCheck(
  project: string,
  root: string,
  kind: CheckKind,
  result: Result,
) {
  const name = key(project, root, kind);
  try {
    localStorage.setItem(name, JSON.stringify(result));
  } catch (error) {
    localStorage.removeItem(name);
    throw error;
  }
}
export async function signature(item?: Pick<Entry, "id" | "title" | "body">) {
  if (!item) return "";
  const data = new TextEncoder().encode(
    JSON.stringify([item.id, item.title, item.body]),
  );
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

export function checkReason(
  result: Result,
  expected: string,
  current?: Revision,
) {
  if (!expected || expected !== result.signature) return "Command changed";
  if (!current || !result.revision) return "Files not verified";
  if (current.branch !== result.revision.branch) return "Different branch";
  if (current.head !== result.revision.head) return "Commit changed";
  if (current.stamp !== result.revision.stamp) return "Files changed";
  return "";
}
