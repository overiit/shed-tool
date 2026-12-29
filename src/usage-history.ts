import type { Chat, Message } from "./state";

export type Source = "local" | "runner" | "shared" | "private";
export type UsageRecord<T> = T & { privateChat?: boolean };
type Conversation = UsageRecord<Pick<Chat, "branch" | "id" | "title">>;
export type Report = {
  id: string;
  at: number;
  project: string;
  branch: string;
  provider: string;
  thread?: string;
  title?: string;
  key: string;
  source: Source;
  specialist?: boolean;
  incomplete?: boolean;
  stopped?: "interrupted" | "failed";
  usage: Record<string, number>;
};
const fields = [
  "input_tokens",
  "output_tokens",
  "cache_read_input_tokens",
  "cached_input_tokens",
  "cache_creation_input_tokens",
  "total_cost_usd",
] as const;

export function readUsage(value: unknown) {
  const data = (value && typeof value === "object" ? value : {}) as Record<
    string,
    unknown
  >;
  const usage: Report["usage"] = {};
  let incomplete = false;
  for (const field of fields) {
    const n = data[field];
    if (
      typeof n === "number" &&
      Number.isFinite(n) &&
      n >= 0 &&
      (field === "total_cost_usd" || Number.isSafeInteger(n))
    )
      usage[field] = n;
    else if (field !== "total_cost_usd" && n !== undefined) incomplete = true;
  }
  if (usage.input_tokens === undefined || usage.output_tokens === undefined)
    incomplete = true;
  if (usage.cached_input_tokens > (usage.input_tokens ?? 0)) {
    incomplete = true;
    delete usage.cached_input_tokens;
  }
  if (usage.cached_input_tokens && usage.cache_read_input_tokens) {
    incomplete = true;
    delete usage.cache_read_input_tokens;
  }
  return { usage, incomplete };
}

function indexChats(chats: Conversation[]) {
  return new Map(
    chats.map((c) => [
      c.id,
      { branch: c.branch, title: c.title, privateChat: c.privateChat },
    ]),
  );
}
export function reports(
  project: string,
  messages: UsageRecord<Message>[],
  chats: Conversation[] = [],
) {
  return scan(project, messages, indexChats(chats));
}
function scan(
  project: string,
  messages: UsageRecord<Message>[],
  chats: ReturnType<typeof indexChats>,
) {
  const result: Report[] = [];
  for (const m of messages) {
    if (
      m.role !== "assistant" ||
      !Number.isFinite(m.at) ||
      m.at < 0 ||
      m.at > Date.now() + 86400000
    )
      continue;
    const thread =
      typeof m.thread === "string" && m.thread ? m.thread : undefined;
    const chat = thread && chats.get(thread);
    const source =
      m.privateChat || (chat && chat.privateChat)
        ? "private"
        : (m.usageSource ??
          (m.runnerOrigin
            ? "runner"
            : m.sharedProject || m.live?.local === false
              ? "shared"
              : "local"));
    let index = 0;
    for (const e of m.events) {
      if (e.type !== "usage" || !e.usage || typeof e.usage !== "object")
        continue;
      const data = e.usage as Record<string, unknown>;
      const id = JSON.stringify([e.id || m.id, index++]);
      const { usage, incomplete } = readUsage(data);
      if (!Object.keys(usage).length && !fields.some((name) => name in data))
        continue;
      const specialist = /^(Codex|Claude Code) usage$/i.exec(e.text)?.[1];
      const name = specialist || m.author;
      const provider = /^codex$/i.test(name)
        ? "Codex"
        : /^claude( code)?$/i.test(name)
          ? "Claude Code"
          : "Other";
      const model =
        typeof data.model === "string" &&
        /^[a-z0-9][a-z0-9._:@/\[\]-]{0,199}$/i.test(data.model)
          ? data.model
          : data.model
            ? "Unknown model"
            : "Default";
      result.push({
        id,
        source,
        thread,
        title:
          chat && chat.branch === m.branch && typeof chat.title === "string"
            ? chat.title.slice(0, 128)
            : undefined,
        provider,
        specialist: !!specialist,
        incomplete,
        stopped:
          m.state === "interrupted" || m.state === "failed"
            ? m.state
            : undefined,
        project,
        branch: m.branch,
        at: m.at,
        key: provider + " / " + model,
        usage,
      });
    }
  }
  return result;
}

export async function savedReports(
  path: string,
  read: (
    key: string,
    onChats: (chats: Conversation[]) => void,
  ) => AsyncIterable<Message[]>,
  active: () => boolean,
) {
  for (let attempt = 0; ; attempt++) {
    const rows: Report[] = [];
    try {
      let chats = indexChats([]);
      for await (const batch of read(path, (values) => {
        chats = indexChats(values);
      })) {
        if (!active()) return [];
        rows.push(...scan(path, batch, chats));
      }
      return rows;
    } catch (error) {
      if (attempt || !active()) throw error;
    }
  }
}

export function deduplicate(
  rows: Report[],
  branch = "",
  localTarget?: (row: Report) => boolean,
) {
  const links = new Map<string, Report>();
  const seen = new Map<string, Report>();
  const priority = { local: 2, runner: 1, shared: 0, private: 0 };
  function keep(map: Map<string, Report>, id: string, row: Report) {
    const was = map.get(id);
    if (
      !was ||
      priority[row.source] > priority[was.source] ||
      (priority[row.source] === priority[was.source] && prefer(row, was))
    )
      map.set(id, row);
  }
  for (const row of rows) {
    if (branch && row.branch !== branch) continue;
    const id = row.source === "private" ? "private:" + row.id : row.id;
    if (localTarget?.(row)) keep(links, id, row);
    keep(seen, id, row);
  }
  for (const [id, location] of links) {
    const row = seen.get(id)!;
    if (
      row !== location &&
      row.source === location.source &&
      row.key === location.key &&
      !localTarget?.(row)
    )
      seen.set(id, {
        ...row,
        project: location.project,
        branch: location.branch,
        thread: location.thread,
        title: location.title,
      });
  }
  return [...seen.values()].sort((a, b) => a.at - b.at);
}

function prefer(row: Report, previous: Report) {
  const score = (r: Report) =>
    Object.keys(r.usage).length +
    (r.stopped ? 0.5 : 0) +
    (r.incomplete ? 0 : 4) +
    (r.usage.total_cost_usd === undefined ? 0 : 16);
  return score(row) !== score(previous)
    ? score(row) > score(previous)
    : JSON.stringify(row) < JSON.stringify(previous);
}

export function dateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export function localDate(date: string) {
  return new Date(date + "T00:00:00");
}
export function previousDay(days: number, now = new Date()) {
  const date = new Date(now);
  date.setDate(now.getDate() - days);
  return dateKey(date);
}
export function buckets(rows: Report[], from: string, to: string) {
  const first = localDate(from),
    last = localDate(to);
  const days = Math.round((+last - +first) / 86400000) + 1;
  if (!Number.isFinite(days) || days < 1) return [];
  const step = Math.ceil(days / 32);
  const groups = [];
  let i = 0;
  for (let offset = 0; offset < days; offset += step) {
    const start = previousDay(-offset, first);
    const end = previousDay(-Math.min(days - 1, offset + step - 1), first);
    const until = +localDate(previousDay(-1, localDate(end)));
    const records: Report[] = [];
    while (i < rows.length && rows[i].at < until) records.push(rows[i++]);
    groups.push({ start, end, records });
  }
  return groups;
}

export function conversations(rows: Report[]) {
  const groups = new Map<string, Report[]>();
  for (const row of rows) {
    const key = JSON.stringify([
      row.project,
      row.branch,
      row.source === "private",
      row.thread ?? null,
      row.thread ? null : row.id,
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return [...groups]
    .map(([key, records]) => ({
      key,
      records: records.sort((a, b) => b.at - a.at),
    }))
    .sort((a, b) => b.records[0].at - a.records[0].at);
}

export function chatLookup(
  project: string,
  chats: Conversation[],
  workspaces: { path: string; branch?: string | null }[],
) {
  const ids = new Map(chats.map((c) => [c.id, c]));
  const paths = new Map<string, string | undefined>();
  for (const w of workspaces)
    if (w.branch) paths.set(w.branch, paths.has(w.branch) ? undefined : w.path);
  return (row: Report) => {
    if (!row.thread || project !== row.project) return;
    const chat = ids.get(row.thread),
      root = paths.get(row.branch);
    if (
      root &&
      chat &&
      chat.branch === row.branch &&
      !!chat.privateChat === (row.source === "private")
    )
      return { root, thread: chat.id };
  };
}
