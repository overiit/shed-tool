import type { VersionInfo } from "./version";
export const MAX_FILE = 64 * 1024 * 1024;
export const BUILD_CHUNK = 8 * 1024 * 1024;
export const MAX_EVENT = 1024 * 1024;
export const PRESENCE_TTL = 30_000;
export type Project = { id: string; name: string; repo: string };
export const MAX_BUNDLE = 16 * 1024 * 1024;
export type ProjectCopy = {
  branch: "main" | "master";
  head: string;
  sha: string;
  size: number;
  published: number;
};
export type Sender = { keyId?: string; label?: string };
export type Session = Sender & {
  version?: VersionInfo;
  serverId?: string;
  instance?: string;
  project: Project;
  owner: boolean;
  storage: string;
};
export type Location = { branch: string; thread?: string };
export type Profile = { deviceId: string; nickname: string };
export type PresenceInput = Location & {
  typing?: string;
  x?: number;
  y?: number;
  files?: string[];
};
export type Presence = Sender & Profile & PresenceInput & { seen: number };
export type WriteEvent = Profile &
  Location & {
    id: string;
    kind: string;
    payload: any;
  };
export type SyncEvent = Sender & WriteEvent & { seq: number; created: number };
export type Feed = {
  projectName?: string;
  serverTime?: number;
  events: SyncEvent[];
  peers?: Presence[];
  revision: string;
  more: boolean;
};
export type AccessKey = { id: string; label: string };
export type Handoff = {
  branch: string;
  head: string;
  remote?: string;
  summary?: string;
  thread?: string;
  target?: string;
};
export const isText = (value: unknown, limit: number): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= limit &&
  !/[\x00-\x1f]/.test(value);
export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(value);
export const isFileId = (value: string) => /^[a-f0-9]{64}$/.test(value);
export const presencePath = (value: unknown): value is string =>
  isText(value, 1024) &&
  !/[\\:\u202a-\u202e\u2066-\u2069]/.test(value) &&
  !value
    .split("/")
    .some(
      (part) =>
        !part ||
        /^[. ]+$/.test(part) ||
        /^(?:\.git|\.ssh|\.env(?:\..*)?|\.aws|credentials(?:\..*)?|auth\.json|id_(?:rsa|ed25519)|.*\.(?:pem|key|pfx))$/i.test(
          part,
        ),
    );
const isProfile = (input: Profile & Location) =>
  input &&
  isId(input.deviceId) &&
  isText(input.nickname, 64) &&
  isText(input.branch, 512) &&
  (input.thread === undefined || isText(input.thread, 256));
export function contentKind(kind: string) {
  if (kind === "investigation") return "message";
  if (kind === "proposal") return "entry";
  return kind;
}
export const reasonLimit = 600;
export function validEvent(input: WriteEvent) {
  if (
    !isProfile(input) ||
    !isId(input.id) ||
    !isId(input.kind) ||
    input.payload === undefined
  )
    return false;
  const p = input.payload;
  if (input.kind === "message-interrupted")
    return !!input.thread && isId(p?.id) && Object.keys(p).length === 1;
  const kind = contentKind(input.kind);
  if (!["entry", "message"].includes(kind)) return true;
  if (input.kind === "investigation" && p?.investigating !== true) return false;
  if (input.kind === "message" && p?.investigating === true) return false;
  if (
    input.kind === "entry" &&
    p?.type === "task" &&
    ["Suggested", "Dismissed"].includes(p.stage)
  )
    return false;
  if (
    input.kind === "proposal" &&
    (p?.type !== "task" || !["Suggested", "Dismissed"].includes(p.stage))
  )
    return false;
  if (
    !p ||
    !isId(p.id) ||
    typeof p.title !== "string" ||
    !Array.isArray(p.files) ||
    p.files.length > 128
  )
    return false;
  for (const file of p.files) {
    if (file?.unavailable !== undefined) {
      if (file.unavailable !== true || Object.keys(file).length !== 1)
        return false;
      continue;
    }
    if (!file || !isText(file.name, 1024)) return false;
    if (file.folder) {
      if (!isText(file.source, 2048) || file.hash) return false;
    } else if (typeof file.hash !== "string" || !isFileId(file.hash))
      return false;
  }
  if (kind === "entry")
    return (
      typeof p.body === "string" &&
      (p.dismissalReason === undefined ||
        (input.kind === "proposal" &&
          p.stage === "Dismissed" &&
          typeof p.dismissalReason === "string" &&
          p.dismissalReason.length <= reasonLimit)) &&
      Number.isFinite(p.updated) &&
      isText(p.type, 32)
    );
  return (
    !!input.thread &&
    ["user", "assistant", "comment"].includes(p.role) &&
    typeof p.text === "string" &&
    Array.isArray(p.events) &&
    p.events.every(
      (e: unknown) =>
        !!e &&
        typeof e === "object" &&
        "text" in e &&
        typeof e.text === "string",
    )
  );
}
export const validPresence = (input: PresenceInput & Profile) =>
  isProfile(input) &&
  (input.typing === undefined ||
    (typeof input.typing === "string" && input.typing.length <= 2048)) &&
  (input.files === undefined ||
    (Array.isArray(input.files) &&
      input.files.length <= 128 &&
      input.files.every((file) => isText(file, 1024)))) &&
  [input.x, input.y].every(
    (v) => v === undefined || (Number.isFinite(v) && v >= 0 && v <= 1),
  );

const optionalStrings = (...items: unknown[]) =>
  items.every((s) => s === undefined || typeof s === "string");

export function desktopEvent(event: SyncEvent) {
  if (!validEvent(event) || !Number.isSafeInteger(event.created)) return false;
  const p = event.payload;
  const kind = contentKind(event.kind);
  if (!["entry", "message"].includes(kind)) return false;
  for (const file of p.files) {
    if (!optionalStrings(file.mime, file.source)) return false;
    if (
      file.source !== undefined &&
      /^(?:[\\\/]|[a-z]:)|(?:^|[\\\/])\.\.(?:$|[\\\/])/i.test(file.source)
    )
      return false;
    const mark = file.mark;
    if (
      mark !== undefined &&
      (!mark ||
        typeof mark.label !== "string" ||
        !optionalStrings(mark.part, mark.note) ||
        ![mark.x, mark.y, mark.time].every(
          (v) => v === undefined || Number.isFinite(v),
        ))
    )
      return false;
  }
  if (kind === "entry") {
    if (
      !["doc", "task", "handoff", "action", "license", "setting"].includes(
        p.type,
      ) ||
      !optionalStrings(
        p.stage,
        p.investigation,
        p.parentSuggestion,
        p.handoffNote,
        p.branch,
        p.path,
        p.thread,
        p.actionGroup,
        p.actionTags,
      ) ||
      (p.evidenceIds !== undefined &&
        (p.type !== "task" ||
          !Array.isArray(p.evidenceIds) ||
          p.evidenceIds.length > 128 ||
          !p.evidenceIds.every((id: unknown) => isText(id, 384)))) ||
      (p.ideaIds !== undefined &&
        (p.type !== "task" ||
          !Array.isArray(p.ideaIds) ||
          p.ideaIds.length > 128 ||
          !p.ideaIds.every(isId))) ||
      (p.revision !== undefined && !isId(p.revision)) ||
      (p.baseRevision !== undefined && !isId(p.baseRevision)) ||
      (p.deleted !== undefined && typeof p.deleted !== "boolean")
    )
      return false;
    return (
      p.type !== "handoff" ||
      (p.branch === event.branch &&
        p.thread === event.thread &&
        /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(p.body))
    );
  }
  return (
    optionalStrings(p.author, p.parent) &&
    (p.append === undefined ||
      (p.append === true &&
        p.role === "assistant" &&
        p.state === "working" &&
        p.files.length === 0)) &&
    (p.at === undefined || Number.isFinite(p.at)) &&
    (p.state === undefined ||
      ["working", "done", "failed", "interrupted"].includes(p.state)) &&
    p.events.every((e: Record<string, unknown>) =>
      optionalStrings(e.type, e.path, e.id, e.status),
    )
  );
}
export const runnerStages = [
  "preparing",
  "fetching",
  "checking",
  "running",
  "collecting",
  "packaging",
  "uploading",
  "finishing",
] as const;
export type RunnerStage = (typeof runnerStages)[number];
export const validStage = (value: unknown): value is RunnerStage =>
  runnerStages.some((s) => s === value);
