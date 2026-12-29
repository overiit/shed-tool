import type { Entry, Project } from "./state";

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

export function rememberText(p: Project, row: Entry) {
  const { id, revision, title, body, sharedProject, updated } = row;
  if (
    !revision ||
    !sharedProject ||
    row.deleted ||
    title.length + body.length > 128000 ||
    (row.type !== "task" && row.type !== "doc")
  )
    return;
  const versions = (p.reviewBases ??= {});
  const key = versionKey(sharedProject, id);
  versions[key] = [
    { id, revision, title, body, sharedProject, updated },
    ...(versions[key] || []).filter((r) => r.revision !== revision),
  ].slice(0, 5);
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
    (!row.sharedProject || row.sharedProject === project) &&
    (!row.reviewProject || row.reviewProject === project) &&
    (row.type === "task" || row.type === "doc")
  );
}
