import type { Entry, Project, TextVersion } from "./state";

export const noReview = {
  needsReview: undefined,
  reviewSource: undefined,
  reviewFields: undefined,
  reviewPending: undefined,
  reviewEvent: undefined,
  reviewBase: undefined,
  reviewOriginal: undefined,
  reviewProject: undefined,
};

function versionKey(project: string, id: string) {
  return JSON.stringify([project, id]);
}

type Bases = NonNullable<Project["reviewBases"]>;
const budgets = new WeakMap<
  Bases,
  { used: number; sizes: Map<string, number> }
>();

function size(rows: TextVersion[]) {
  return rows.reduce((sum, r) => sum + r.title.length + r.body.length, 0);
}

function budget(versions: Bases) {
  const cached = budgets.get(versions);
  if (cached) return cached;
  const index = { used: 0, sizes: new Map<string, number>() };
  for (const [key, rows] of Object.entries(versions)) {
    const chars = size(rows);
    index.used += chars;
    index.sizes.set(key, chars);
  }
  budgets.set(versions, index);
  return index;
}

function remove(versions: Bases, key: string) {
  const index = budget(versions);
  index.used -= index.sizes.get(key) ?? 0;
  index.sizes.delete(key);
  delete versions[key];
}

export function restrictedEntry(row: Entry, p: Project) {
  return (
    (!!row.thread &&
      p.chats.some((chat) => chat.id === row.thread && chat.privateChat)) ||
    row.attachments.some((file) => file.privateChat)
  );
}

export function rememberText(p: Project, row: Entry) {
  const { id, revision, title, body, sharedProject, updated } = row;
  if (
    !revision ||
    !sharedProject ||
    row.deleted ||
    row.localOnly ||
    restrictedEntry(row, p) ||
    title.length + body.length > 128000 ||
    (row.type !== "task" && row.type !== "doc")
  )
    return;
  const versions = (p.reviewBases ??= {});
  const key = versionKey(sharedProject, id);
  const previous = versions[key];
  remove(versions, key);
  versions[key] = [
    { id, revision, title, body, sharedProject, updated },
    ...(previous || []).filter((r) => r.revision !== revision),
  ].slice(0, 5);
  const index = budget(versions);
  const chars = size(versions[key]);
  index.used += chars;
  index.sizes.set(key, chars);
  while (index.used > 1_000_000 || index.sizes.size > 512) {
    remove(versions, index.sizes.keys().next().value!);
  }
}

export function copyText(row: Entry, field: "title" | "body") {
  return field === "title" && row.reviewSource
    ? row.title.replace(/ \((?:conflict|local) copy\)$/, "")
    : row[field];
}

export function reviewFlags(
  p: Project,
  row: Entry,
  prior?: Entry,
  origin?: { id: string; project?: string; base?: string; revision?: string },
) {
  const source = origin ? origin.id : prior?.reviewSource;
  const project = origin
    ? origin.project
    : (prior?.reviewProject ?? prior?.sharedProject);
  if (
    !source ||
    source === row.id ||
    (!origin &&
      prior?.sharedProject &&
      row.sharedProject &&
      prior.sharedProject !== row.sharedProject)
  )
    return {
      ...noReview,
      needsReview: source ? undefined : prior?.needsReview,
    };
  const rev = origin ? origin.base : prior?.reviewBase;
  const base =
    project && rev
      ? p.reviewBases?.[versionKey(project, source)]?.find(
          (v) => v.revision === rev,
        )
      : undefined;
  const same =
    !origin && prior && prior.title === row.title && prior.body === row.body;
  const text = { ...row, reviewSource: source };
  return {
    ...noReview,
    needsReview: origin ? true : prior?.needsReview,
    reviewSource: source,
    reviewBase: rev,
    reviewProject: project,
    reviewOriginal: origin ? origin.revision : prior?.reviewOriginal,
    reviewFields: base
      ? (["title", "body"] as const).filter(
          (k) => base[k] !== copyText(text, k),
        )
      : same
        ? prior.reviewFields
        : undefined,
    reviewPending: same ? prior.reviewPending : undefined,
    reviewEvent: same ? prior.reviewEvent : undefined,
  };
}

export function clearPending(copy: Entry, accepted = false) {
  if (accepted) copy.needsReview = undefined;
  copy.reviewEvent = undefined;
  copy.reviewPending = undefined;
}

export function inReviewScope(row: Entry, p: Project) {
  const project = p.config?.projectId ?? p.previousLink?.projectId;
  return (
    !row.deleted &&
    !restrictedEntry(row, p) &&
    (!row.sharedProject || row.sharedProject === project) &&
    (!row.reviewProject || row.reviewProject === project) &&
    (row.type === "task" || row.type === "doc")
  );
}

export function forgetText(p: Project, id: string, project?: string) {
  if (project && p.reviewBases) remove(p.reviewBases, versionKey(project, id));
}

export function savedText(p: Project) {
  const project = p.config?.projectId ?? p.previousLink?.projectId;
  return (
    !!project &&
    (p.beforeReview?.some((r) => r.sharedProject === project) ||
      Object.values(p.reviewBases ?? {}).some(
        (rows) => rows[0]?.sharedProject === project,
      ))
  );
}

export function clearText(p: Project, project: string) {
  p.beforeReview = p.beforeReview?.filter((r) => r.sharedProject !== project);
  for (const [key, versions] of Object.entries(p.reviewBases ?? {})) {
    if (versions[0]?.sharedProject === project && p.reviewBases)
      remove(p.reviewBases, key);
  }
}
