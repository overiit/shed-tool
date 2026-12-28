import type { Entry } from "./state";

export type Shortcut = "run" | "prepare" | "build";
type Approval = Pick<Entry, "id" | "title" | "body" | "revision">;
const storageKey = (root: string) => "shed.play." + root;

export function approved(root: string, entries: Entry[]) {
  const match: Partial<Record<Shortcut, Entry>> = {};
  try {
    const saved = JSON.parse(
      localStorage.getItem(storageKey(root)) || "{}",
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
          e.body === row.body &&
          e.revision === row.revision,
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
) {
  const shortcuts = approved(root, entries);
  const next: Partial<Record<Shortcut, Approval>> = {};
  if (slot && slot !== "build") {
    delete shortcuts.run;
    delete shortcuts.prepare;
  }
  for (const key of ["run", "prepare", "build"] as const) {
    const e = key === slot ? item : shortcuts[key];
    if (!e || (e.id === item.id && key !== slot)) continue;
    const { id, title, body, revision } = e;
    next[key] = { id, title, body, revision };
  }
  localStorage.setItem(storageKey(root), JSON.stringify(next));
}
