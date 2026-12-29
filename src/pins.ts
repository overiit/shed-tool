import type { Message } from "./state";
import type { Attachment } from "./media";

export type Pin = { x: number; y: number; image: number; name: string };
export type NoteView = {
  parent: string;
  thread: string;
  image: number;
  name: string;
  active?: string;
  draft?: Pin;
};
export function readPin(value: unknown): Pin | undefined {
  if (!value || typeof value !== "object") return;
  const { x, y, name, image } = value as Pin;
  if (
    ![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) ||
    typeof name !== "string" ||
    !Number.isSafeInteger(image) ||
    image < 0
  )
    return;
  return { x, y, name, image };
}
export function slot(parent: Message, item: Attachment) {
  const { sharedIndex, originalSlot } = item as {
    sharedIndex?: number;
    originalSlot?: number;
  };
  const index = originalSlot ?? sharedIndex;
  return "senderKey" in parent && parent.senderKey && index !== undefined
    ? index
    : parent.attachments.indexOf(item);
}
export function imageFor(parent: Message, view: NoteView) {
  const matches = parent.attachments.filter((a) => a.name === view.name);
  const exact = matches.find((a) => slot(parent, a) === view.image);
  if (exact) return exact;
  const legacy = matches.length === 1 && matches[0];
  if (
    legacy &&
    "sharedIndex" in legacy &&
    !("originalSlot" in legacy && legacy.originalSlot !== undefined) &&
    !("incoming" in parent && parent.incoming)
  )
    return legacy;
}
export const draftKey = (view: NoteView) =>
  "pin/" +
  JSON.stringify([
    view.thread,
    view.parent,
    view.image,
    view.name,
    view.active,
  ]);
const order = (a: Message, b: Message) =>
  a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export function pinsFor(rows: Message[], view: NoteView) {
  const children = new Map<string, Message[]>();
  for (const row of rows) {
    if (row.role !== "comment" || row.thread !== view.thread || !row.parent)
      continue;
    if (!children.has(row.parent)) children.set(row.parent, []);
    children.get(row.parent)!.push(row);
  }
  return (children.get(view.parent) || []).sort(order).flatMap((row) => {
    const point = row.pin;
    if (!point || point.image !== view.image || point.name !== view.name)
      return [];
    const replies = (children.get(row.id) || []).sort(order);
    const done = replies.findLast((r) => r.resolved != null)?.resolved ?? false;
    return [
      { row, point, done, replies: replies.filter((r) => r.resolved == null) },
    ];
  });
}
