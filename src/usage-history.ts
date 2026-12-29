import type { Message } from "./state";

export type Source = "local" | "runner" | "shared";
export type Report = {
  id: string;
  at: number;
  project: string;
  branch: string;
  provider: string;
  key: string;
  source: Source;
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

export function reports(project: string, messages: Message[]) {
  const result: Report[] = [];
  for (const m of messages) {
    if (
      m.role !== "assistant" ||
      !Number.isFinite(m.at) ||
      m.at < 0 ||
      m.at > Date.now() + 86400000
    )
      continue;
    const source =
      m.usageSource ??
      (m.runnerOrigin
        ? "runner"
        : m.sharedProject || m.live?.local === false
          ? "shared"
          : "local");
    let index = 0;
    for (const e of m.events) {
      if (e.type !== "usage" || !e.usage || typeof e.usage !== "object")
        continue;
      const data = e.usage as Record<string, unknown>;
      const usage: Report["usage"] = {};
      const id = JSON.stringify([e.id || m.id, index++]);
      for (const field of fields) {
        const n = data[field];
        if (
          typeof n === "number" &&
          Number.isFinite(n) &&
          n >= 0 &&
          (field === "total_cost_usd" || Number.isSafeInteger(n))
        )
          usage[field] = n;
      }
      if (usage.cached_input_tokens > (usage.input_tokens ?? 0))
        delete usage.cached_input_tokens;
      if (!Object.keys(usage).length) continue;
      const name = /^(Codex|Claude Code) usage$/i.exec(e.text)?.[1] || m.author;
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
        provider,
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
  read: (key: string) => AsyncIterable<Message[]>,
  active: () => boolean,
) {
  for (let attempt = 0; ; attempt++) {
    const rows: Report[] = [];
    try {
      for await (const batch of read(path)) {
        if (!active()) return [];
        rows.push(...reports(path, batch));
      }
      return rows;
    } catch (error) {
      if (attempt || !active()) throw error;
    }
  }
}

export function deduplicate(rows: Report[], branch = "") {
  const seen = new Map<string, Report>();
  const priority = { local: 2, runner: 1, shared: 0 };
  for (const row of rows) {
    if (branch && row.branch !== branch) continue;
    const was = seen.get(row.id);
    if (
      !was ||
      priority[row.source] > priority[was.source] ||
      (priority[row.source] === priority[was.source] && prefer(row, was))
    )
      seen.set(row.id, row);
  }
  return [...seen.values()].sort((a, b) => a.at - b.at);
}

function prefer(row: Report, previous: Report) {
  const score = (r: Report) =>
    Object.keys(r.usage).length +
    (r.usage.total_cost_usd === undefined ? 0 : 8);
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
