import {
  get,
  getMany,
  createStore,
  promisifyRequest,
  update,
} from "idb-keyval";
import type { Attachment } from "./media";
import type { Choice } from "./choices";
import type { Config } from "../sync/client";
export const uuid = () => crypto.randomUUID();
export const providers = ["Codex", "Claude Code"];
export type QueuedPrompt = Pick<
  Chat,
  | "draft"
  | "agent"
  | "choices"
  | "attachments"
  | "delegate"
  | "readonly"
  | "privateChat"
> & {
  concepts?: boolean;
  conceptLimit?: number;
  id: string;
  root: string;
  branch: string;
  target?: string;
  server?: string;
  project?: string;
  member?: string;
};
export type Chat = {
  investigation?: { concepts: boolean; limit?: number };
  privateChat?: boolean;
  handoff?: string;
  note?: string;
  queue?: QueuedPrompt[];
  queuePaused?: boolean;
  id: string;
  title: string;
  branch: string;
  draft: string;
  attachments: Attachment[];
  agent: number;
  choices: Record<number, Choice>;
  delegate: boolean;
  readonly: boolean;
  closed?: boolean;
  manualTitle?: boolean;
};
export type EventLine = {
  callId?: string;
  exitCode?: number;
  detail?: string;
  id: string;
  type: string;
  text: string;
  path?: string;
  usage?: unknown;
  status?: string;
};
export type Message = {
  investigationRequest?: { id: string; concepts: boolean; limit?: number };
  usageSource?: "local" | "runner" | "shared";
  pin?: import("./pins").Pin;
  feedback?: import("./feedback").Feedback;
  resolved?: boolean;
  privateChat?: boolean;
  sharedProject?: string;
  live?: {
    project: string;
    key: string;
    device: string;
    id: string;
    branch: string;
    thread: string;
    local: boolean;
  };
  continuation?: boolean;
  id: string;
  thread: string;
  branch: string;
  author: string;
  role: "user" | "assistant" | "comment";
  parent?: string;
  text: string;
  at: number;
  attachments: Attachment[];
  events: EventLine[];
  runnerOrigin?: {
    url: string;
    project: string;
    keyId: string;
    recovery?:
      "unconfirmed" | "unavailable" | "access" | "expired" | "done" | "failed";
  };
  remoteAction?: {
    origin?: Message["runnerOrigin"];
    source?: { head: string; tree: string; count: number };
    name: string;
    device: string;
    platform: string;
    zip: boolean;
    stage:
      | import("../sync/protocol").RunnerStage
      | "local"
      | "sending"
      | "queued"
      | "applying";
    contact?:
      "retrying" | "unknown" | "stopping" | "cancelled" | "expired" | "unsent";
    checked?: number;
    beat?: number;
    percent?: number;
    ended?: number;
    artifact?: Message["runnerOrigin"];
  };
  checkpoint?: string;
  state?: "working" | "done" | "interrupted" | "failed";
};
export type Entry = {
  ideaIds?: string[];
  evidenceIds?: string[];
  investigation?: string;
  parentSuggestion?: string;
  dismissalReason?: string;
  creator?: string;
  handoffNote?: string;
  needsReview?: boolean;
  reviewSource?: string;
  reviewFields?: ("title" | "body")[];
  reviewPending?: string;
  reviewEvent?: string;
  reviewBase?: string;
  reviewOriginal?: string;
  reviewProject?: string;
  pendingEvent?: string;
  awaitingEcho?: boolean;
  revision?: string;
  baseRevision?: string;
  localOnly?: boolean;
  sharedProject?: string;
  id: string;
  type: "doc" | "task" | "license" | "action" | "handoff" | "setting";
  title: string;
  body: string;
  attachments: Attachment[];
  stage?: string;
  privateAction?: boolean;
  actionGroup?: string;
  actionTags?: string;
  branch?: string;
  thread?: string;
  path?: string;
  updated: number;
  deleted?: boolean;
};
export type Place = {
  file?: import("./Editor").EditorLocation;
  root: string;
  page: string;
  thread: string;
  item?: string;
  shelf?: "page" | "panel" | null;
};
export type WorkspaceMode = "pinned" | "hidden" | "archived";
export type TextVersion = Pick<
  Entry,
  "id" | "revision" | "title" | "body" | "sharedProject" | "updated"
>;
export type Project = {
  beforeReview?: TextVersion[];
  reviewBases?: Record<string, TextVersion[]>;
  privateRuns?: Record<string, string>;
  activity?: import("./catchup").Activity;
  teamTrees?: import("./SharedWorkspaces").Inventory[];
  recentTrees?: string[];
  suspendedPlaces?: Record<string, Place>;
  closedBranches?: string[];
  closedPaths?: Record<string, string>;
  workspaceModes?: Record<string, WorkspaceMode>;
  taskView?: "board" | "list" | "suggestions";
  replies: Record<
    string,
    {
      text: string;
      attachments: Attachment[];
      feedback?: boolean;
      photo?: import("./pins").NoteView;
    }
  >;
  cursorProject?: string;
  investigationCursor?: number;
  deferredEntries?: Record<string, Entry & { baseline?: boolean }>;
  entryHeads?: Record<string, string>;
  pending?: { chat: Chat; task?: string; manualBase?: string };
  chats: Chat[];
  messages: Message[];
  entries: Entry[];
  active: Record<string, string>;
  titles: Record<string, string>;
  config?: Config;
  previousLink?: import("../sync/client").LinkIdentity;
  place?: Place;
  disabled: string[];
  searches: string[];
  imports: Record<string, Attachment[]>;
  panels: Record<string, number>;
  lastSeq: number;
};
export const newChat = (branch: string): Chat => ({
  id: uuid(),
  title: "New chat",
  draft: "",
  agent: 0,
  choices: {},
  attachments: [],
  branch,
  delegate: false,
  readonly: false,
});
export const entry = (
  type: Entry["type"],
  title: string,
  body = "",
): Entry => ({
  id: uuid(),
  title,
  body,
  type,
  attachments: [],
  updated: Date.now(),
});
export const blank = (): Project => ({
  chats: [],
  messages: [],
  entries: [],
  active: {},
  titles: {},
  disabled: [],
  searches: [],
  panels: {},
  replies: {},
  imports: {},
  lastSeq: 0,
});
export function nameChat(p: Project, c: Chat, title: string, manual = false) {
  const base = title.replace(/\s+/g, " ").trim().slice(0, 75) || "New chat";
  const used = new Set(
    p.chats
      .filter((x) => x !== c && !x.closed && x.branch === c.branch)
      .map((x) => x.title.toLowerCase()),
  );
  let next = base,
    n = 1;
  while (used.has(next.toLowerCase())) next = base + " " + ++n;
  c.title = next;
  if (manual) c.manualTitle = true;
}
export function reopenChat(
  p: Project,
  c: Chat,
  notify?: (message: string) => void,
) {
  if (!c.closed) return;
  const title = c.title;
  if (
    p.chats.some(
      (other) =>
        !other.closed &&
        other.branch === c.branch &&
        other.title.toLowerCase() === c.title.toLowerCase(),
    )
  )
    nameChat(
      p,
      c,
      !c.manualTitle && /^New chat(?: \d+)?$/.test(c.title)
        ? "New chat"
        : c.title.replace(/ (?:[2-9]|[1-9]\d)$/, ""),
    );
  if (c.manualTitle && c.title !== title)
    notify?.(
      "Reopened " + title + " as " + c.title + " because the name was in use.",
    );
  c.closed = false;
}
export function chatFor(p: Project, branch: string, id = p.active[branch]) {
  let chat =
    p.chats.find((x) => x.branch === branch && x.id === id && !x.closed) ??
    p.chats.find((x) => x.branch === branch && !x.closed);
  if (!chat) {
    const previous = p.chats.find((c) => c.branch === branch && c.id === id);
    chat = addChat(p, branch);
    if (previous?.privateChat) chat.privateChat = true;
  }
  p.active[branch] = chat.id;
  return chat;
}
export function addChat(p: Project, branch: string) {
  const c = newChat(branch);
  nameChat(p, c, c.title);
  p.chats.unshift(c);
  p.active[branch] = c.id;
  return c;
}
export function upsert<T extends { id: string }>(rows: T[], row: T) {
  const old = rows.find((x) => x.id === row.id);
  if (old) Object.assign(old, row);
  else rows.push(row);
}
export const lanes = ["To do", "In progress", "Review", "Done"];
export const keyFor = (p: string) => "workspace:" + p;

type StoredAttachment = Attachment & { blobId?: string };
type Index = Omit<Project, "messages"> & {
  messageIds: string[];
  blobIds: string[];
};
type Snapshot = { fields: unknown[]; files: string[] };
const db = createStore("keyval-store", "keyval");
const blobKeys = new WeakMap<File, string>();
const cache = new WeakMap<
  Project,
  { messages: Map<string, Snapshot>; blobs: Set<string> }
>();
const projectKey = (key: string) => "project:" + key;
const messageKey = (key: string, id: string) =>
  JSON.stringify(["message", key, id]);
const blobKey = (key: string, id: string) => JSON.stringify(["file", key, id]);
export async function storedConfig(key: string) {
  const record = await get<Index | Project>(projectKey(key), db);
  return record?.config || record?.previousLink;
}
export async function savedSignIn(key: string) {
  return (await get<Index | Project>(projectKey(key), db))?.config;
}
export function updateSignIn(
  key: string,
  replace: (current: Config) => Config,
) {
  return update<Index | Project>(
    projectKey(key),
    (record) => {
      if (!record?.config) throw Error("The project is no longer connected.");
      return { ...record, config: replace(record.config) };
    },
    db,
  );
}
export async function* messageBatches(
  key: string,
  onChats?: (chats: Chat[]) => void,
) {
  const data = await get<Index | Project>(projectKey(key), db);
  if (!data) return;
  onChats?.(data.chats ?? []);
  if ("messages" in data) {
    yield data.messages;
    return;
  }
  for (let i = 0; i < data.messageIds.length; i += 100) {
    const ids = data.messageIds.slice(i, i + 100);
    const rows = await getMany<Message>(
      ids.map((id) => messageKey(key, id)),
      db,
    );
    if (rows.some((row) => !row)) throw Error("Incomplete project history.");
    yield rows as Message[];
  }
}
export async function storedLocalWork(key: string) {
  const data = await get<Index | Project>(projectKey(key), db);
  if (!data || data.config || data.previousLink || data.cursorProject)
    throw Error("The separate local project is no longer available.");
  const entries = data.entries.filter(
    (row) =>
      !row.deleted &&
      !row.sharedProject &&
      (row.type === "doc" || row.type === "task"),
  );
  const attachments = entries.flatMap(
    (row) => row.attachments,
  ) as StoredAttachment[];
  const ids = [
    ...new Set(attachments.flatMap((a) => (a.blobId ? [a.blobId] : []))),
  ];
  if (ids.length) {
    const files = await getMany<File>(
      ids.map((id) => blobKey(key, id)),
      db,
    );
    const blobs = new Map(ids.map((id, i) => [id, files[i]]));
    for (const a of attachments)
      if (a.blobId) {
        a.file = blobs.get(a.blobId);
        delete a.blobId;
      }
  }
  return entries;
}
export async function load(key: string): Promise<Project> {
  const data = await get<Index | Project>(projectKey(key), db);
  if (!data) return blank();
  let project: Project;
  const blobs = new Map<string, File>();
  if ("messageIds" in data) {
    const { messageIds, blobIds, ...rest } = data;
    const [rows, files] = await Promise.all([
      getMany<Message>(
        messageIds.map((id) => messageKey(key, id)),
        db,
      ),
      getMany<File>(
        blobIds.map((id) => blobKey(key, id)),
        db,
      ),
    ]);
    if (rows.some((row) => !row) || files.some((file) => !file))
      throw Error(
        "Workspace data is incomplete. Keep the current profile for recovery.",
      );
    project = { ...rest, messages: rows as Message[] };
    blobIds.forEach((id, i) => {
      const file = files[i]!;
      blobs.set(id, file);
      blobKeys.set(file, id);
    });
    cache.set(project, { messages: new Map(), blobs: new Set(blobIds) });
  } else project = data;
  for (const entry of project.entries) {
    if (entry.awaitingEcho && !entry.pendingEvent) {
      entry.localOnly = true;
      entry.awaitingEcho = false;
    }
  }
  for (const copy of project.entries) {
    if (
      copy.reviewPending &&
      !copy.reviewEvent &&
      !project.entries.some(
        (row) =>
          row.id === copy.reviewSource &&
          row.revision === copy.reviewPending &&
          row.awaitingEcho,
      )
    )
      copy.reviewPending = undefined;
  }
  project.replies ??= {};
  for (const chat of project.chats)
    if (chat.queue?.length) chat.queuePaused = true;
  for (const m of project.messages)
    if (m.state === "working" && m.live?.local !== false)
      m.state = "interrupted";
  const groups = [
    ...project.chats,
    ...project.chats.flatMap((chat) => chat.queue ?? []),
    ...project.messages,
    ...project.entries,
    ...Object.values(project.replies),
    ...Object.values(project.deferredEntries || {}),
    ...(project.pending ? [project.pending.chat] : []),
  ].map((row) => row.attachments);
  const urls = new Map<File, string>();
  for (const attachments of [...groups, ...Object.values(project.imports)]) {
    for (const a of attachments as StoredAttachment[]) {
      if (a.blobId) {
        a.file = blobs.get(a.blobId);
        delete a.blobId;
      }
      if (a.file) {
        if (!urls.has(a.file)) urls.set(a.file, URL.createObjectURL(a.file));
        a.url = urls.get(a.file)!;
      }
    }
  }
  return project;
}
const writes = new WeakMap<Project, Promise<void>>();
export function store(key: string, p: Project) {
  const previous = writes.get(p) ?? Promise.resolve();
  const write = previous.catch(() => {}).then(() => persist(key, p));
  writes.set(p, write);
  return write;
}
function persist(key: string, p: Project) {
  return db("readwrite", (store) => {
    const previous = cache.get(p);
    const messages = new Map<string, Snapshot>(),
      blobs = new Set<string>();
    function encode(a: Attachment): StoredAttachment {
      if (!a.file) return a;
      let id = blobKeys.get(a.file);
      if (!id) {
        id = uuid();
        blobKeys.set(a.file, id);
      }
      if (!blobs.has(id) && !previous?.blobs.has(id))
        store.put(a.file, blobKey(key, id));
      blobs.add(id);
      return { ...a, file: undefined, url: "", blobId: id };
    }
    const row = <T extends { attachments: Attachment[] }>(r: T) => ({
      ...r,
      attachments: r.attachments.map(encode),
    });
    const map = <T, U>(source: Record<string, T>, fn: (value: T) => U) =>
      Object.fromEntries(Object.entries(source).map(([k, v]) => [k, fn(v)]));
    try {
      for (const m of p.messages) {
        const old = previous?.messages.get(m.id);
        const fields = [
          ...Object.values(m),
          m.events.length,
          m.attachments.length,
        ];
        if (
          old &&
          old.fields.length === fields.length &&
          fields.every((v, i) => v === old.fields[i])
        ) {
          messages.set(m.id, old);
          for (const id of old.files) blobs.add(id);
          continue;
        }
        const record = row(m);
        messages.set(m.id, {
          fields,
          files: record.attachments.flatMap((a: StoredAttachment) =>
            a.blobId ? [a.blobId] : [],
          ),
        });
        store.put(record, messageKey(key, m.id));
      }
      const { messages: history, ...rest } = p;
      const index: Index = {
        ...rest,
        messageIds: history.map((m) => m.id),
        chats: p.chats.map((chat) => ({
          ...row(chat),
          queue: chat.queue?.map(row),
        })),
        entries: p.entries.map(row),
        pending: p.pending && { ...p.pending, chat: row(p.pending.chat) },
        deferredEntries: p.deferredEntries && map(p.deferredEntries, row),
        replies: map(p.replies, row),
        imports: map(p.imports, (items) => items.map(encode)),
        blobIds: [...blobs],
      };
      store.put(index, projectKey(key));
      for (const id of previous?.blobs || [])
        if (!blobs.has(id)) store.delete(blobKey(key, id));
      for (const id of previous?.messages.keys() || [])
        if (!messages.has(id)) store.delete(messageKey(key, id));
    } catch (e) {
      store.transaction.abort();
      throw e;
    }
    return promisifyRequest(store.transaction).then(() => {
      cache.set(p, { messages, blobs });
    });
  });
}
