import type { Message } from "./state";

export type Feedback = "requested" | { close: string };
export type Request = { source: Message; request: Message };
export function readFeedback(value: unknown): Feedback | undefined {
  if (value === "requested") return value;
  if (
    value &&
    typeof value === "object" &&
    "close" in value &&
    typeof value.close === "string" &&
    value.close.length > 0 &&
    value.close.length <= 128
  )
    return { close: value.close };
}

export function requestsFor(messages: Message[]) {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const closed = new Set<string>();
  const active = new Map<string, Request>();
  for (const m of messages) {
    if (
      m.role !== "comment" ||
      !m.feedback ||
      m.privateChat ||
      m.pin ||
      !m.parent
    )
      continue;
    const source = byId.get(m.parent);
    if (
      !source ||
      source.role === "comment" ||
      source.privateChat ||
      source.thread !== m.thread ||
      source.branch !== m.branch
    )
      continue;
    if (m.feedback === "requested") {
      if (m.text.trim()) active.set(m.id, { source, request: m });
      continue;
    }
    const target = byId.get(m.feedback.close);
    if (
      target?.feedback === "requested" &&
      target.thread === m.thread &&
      target.parent === m.parent
    )
      closed.add(target.id);
  }
  return [...active.values()]
    .filter((r) => !closed.has(r.request.id))
    .reverse();
}

export const question = (m: Message) =>
  m.text.replace(/^Feedback requested: /, "");
