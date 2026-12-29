import type { Entry } from "./state";

export type Shortcut = "run" | "prepare" | "build";
type Approval = Pick<Entry, "id" | "title" | "body">;
const prefix = (project: string) =>
  "shed.play." + JSON.stringify(project) + ":";
const storageKey = (root: string, project: string) => prefix(project) + root;

export function forgetShortcuts(project: string, root?: string) {
  if (root) return localStorage.removeItem(storageKey(root, project));
  for (const key of Object.keys(localStorage))
    if (key.startsWith(prefix(project))) localStorage.removeItem(key);
}

export function approved(root: string, entries: Entry[], project = root) {
  const match: Partial<Record<Shortcut, Entry>> = {};
  try {
    const saved = JSON.parse(
      localStorage.getItem(storageKey(root, project)) || "{}",
    ) as Partial<Record<Shortcut, Approval>>;
    for (const slot of ["run", "prepare", "build"] as const) {
      const row = saved[slot];
      if (!row) continue;
      const item = entries.find(
        (e) =>
          e.id === row.id &&
          e.type === "action" &&
          !e.deleted &&
          e.title === row.title &&
          e.body === row.body,
      );
      if (item) match[slot] = item;
    }
  } catch {
    return {};
  }
  return match;
}

export function assignShortcut(
  root: string,
  entries: Entry[],
  item: Entry,
  slot: Shortcut | "",
  project = root,
) {
  const shortcuts = approved(root, entries, project);
  const next: Partial<Record<Shortcut, Approval>> = {};
  if (slot && slot !== "build") {
    delete shortcuts.run;
    delete shortcuts.prepare;
  }
  for (const key of ["run", "prepare", "build"] as const) {
    const e = key === slot ? item : shortcuts[key];
    if (!e || (e.id === item.id && key !== slot)) continue;
    const { id, title, body } = e;
    next[key] = { id, title, body };
  }
  localStorage.setItem(storageKey(root, project), JSON.stringify(next));
}
