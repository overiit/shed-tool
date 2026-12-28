import { get, set } from "idb-keyval";
import type { Attachment } from "./media";
import type { Choice } from "./choices";
import type { Config } from "../sync/client";
export const uuid = () => crypto.randomUUID();
export const providers = ["Codex", "Claude Code"];
export type Chat = {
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
};
export type EventLine = {
  detail?: string;
  id: string;
  type: string;
  text: string;
  path?: string;
  usage?: unknown;
  status?: string;
};
export type Message = {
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
  checkpoint?: string;
  state?: "working" | "done" | "interrupted" | "failed";
};
export type Entry = {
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
  branch?: string;
  thread?: string;
  path?: string;
  updated: number;
  deleted?: boolean;
};
export type Place = {
  root: string;
  page: string;
  thread: string;
  item?: string;
  shelf?: "page" | "panel" | null;
};
export type Project = {
  cursorProject?: string;
  deferredEntries?: Record<string, Entry>;
  entryHeads?: Record<string, string>;
  pending?: { chat: Chat; task?: string; base: string };
  chats: Chat[];
  messages: Message[];
  entries: Entry[];
  active: Record<string, string>;
  titles: Record<string, string>;
  config?: Config;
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
  imports: {},
  lastSeq: 0,
});
export function chatFor(p: Project, branch: string, id = p.active[branch]) {
  let chat =
    p.chats.find((x) => x.branch === branch && x.id === id && !x.closed) ??
    p.chats.find((x) => x.branch === branch && !x.closed);
  if (!chat) {
    chat = newChat(branch);
    p.chats.unshift(chat);
  }
  p.active[branch] = chat.id;
  return chat;
}
export function addChat(p: Project, branch: string) {
  const c = newChat(branch);
  p.chats.unshift(c);
  p.active[branch] = c.id;
  return c;
}
export function upsert<T extends { id: string }>(rows: T[], row: T) {
  const old = rows.find((x) => x.id === row.id);
  if (old) Object.assign(old, row);
  else rows.push(row);
}
export async function load(key: string): Promise<Project> {
  const p: Project = (await get("project:" + key)) ?? blank();
  for (const m of p.messages)
    if (m.state === "working") m.state = "interrupted";
  for (const row of [
    ...(p.pending ? [p.pending.chat] : []),
    ...p.chats,
    ...p.messages,
    ...p.entries,
  ])
    for (const a of row.attachments)
      if (a.file) a.url = URL.createObjectURL(a.file);
  for (const items of Object.values(p.imports))
    for (const a of items) if (a.file) a.url = URL.createObjectURL(a.file);
  return p;
}
export const store = (key: string, p: Project) => set("project:" + key, p);
export const lanes = ["To do", "In progress", "Review", "Done"];
export const keyFor = (p: string) => "workspace:" + p;
