import type { Entry } from "./state";
import { forgetChecks } from "./check-meta";

export const shortcutTitles = {
  run: "Set up run",
  prepare: "Build before playing",
  test: "Set up test",
  build: "Set up build",
};
export type Shortcut = keyof typeof shortcutTitles;
type Approval = Pick<Entry, "id" | "title" | "body">;
type Saved = Partial<Record<Shortcut, Approval>>;
const slots = Object.keys(shortcutTitles) as Shortcut[];
const launches = (slot: Shortcut | "") => slot === "run" || slot === "prepare";
const prefix = (project: string) =>
  "shed.play." + JSON.stringify(project) + ":";
const storageKey = (root: string, project: string) => prefix(project) + root;

export function forgetShortcuts(project: string, root?: string) {
  forgetChecks(project, root);
  if (root) return localStorage.removeItem(storageKey(root, project));
  for (const key of Object.keys(localStorage))
    if (key.startsWith(prefix(project))) localStorage.removeItem(key);
}

function read(root: string, project: string): Saved {
  const value = JSON.parse(
    localStorage.getItem(storageKey(root, project)) ?? "{}",
  );
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) =>
        !slots.some((slot) => slot === key) ||
        !value[key]?.id ||
        typeof value[key]?.body !== "string" ||
        typeof value[key]?.title !== "string",
    )
  )
    throw Error("Invalid shortcuts");
  return value;
}

export function shortcuts(root: string, entries: Entry[], project = root) {
  const saved: Partial<Record<Shortcut, Entry>> = {};
  let stored: Saved;
  try {
    stored = read(root, project);
  } catch {
    return {
      saved,
      stored: {} as Saved,
      invalid: true,
      lapsed: "run" as Shortcut,
    };
  }
  for (const slot of slots) {
    const row = stored[slot];
    if (!row) continue;
    const item = entries.find(
      (e) =>
        e.id === row.id &&
        e.type === "action" &&
        !e.deleted &&
        e.title === row.title &&
        e.body === row.body,
    );
    if (item) saved[slot] = item;
  }
  const lapsed = slots.find(
    (slot) => launches(slot) && stored[slot] && !saved[slot],
  );
  return { saved, stored, lapsed, invalid: false };
}

function replaces(
  key: Shortcut,
  slot: Shortcut | "",
  old: Approval,
  id?: string,
) {
  return old.id === id || key === slot || (launches(key) && launches(slot));
}

export function replacements(stored: Saved, slot: Shortcut | "", id?: string) {
  return slots.flatMap((key) => {
    const row = stored[key];
    return row &&
      replaces(key, slot, row, id) &&
      !(key === slot && row.id === id)
      ? [row.title]
      : [];
  });
}

export function assignShortcut(
  root: string,
  project: string,
  item: Approval,
  slot: Shortcut | "",
) {
  const next = read(root, project);
  for (const key of slots) {
    const old = next[key];
    if (old && replaces(key, slot, old, item.id)) delete next[key];
  }
  if (slot) {
    const { id, title, body } = item;
    next[slot] = { id, title, body };
  }
  localStorage.setItem(storageKey(root, project), JSON.stringify(next));
}
