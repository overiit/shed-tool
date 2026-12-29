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
  const index = (item as { sharedIndex?: number }).sharedIndex;
  return "senderKey" in parent && parent.senderKey && index !== undefined
    ? index
    : parent.attachments.indexOf(item);
}
export function pinsFor(rows: Message[], view: NoteView) {
  const children = new Map<string, Message[]>();
  for (const row of rows) {
    if (row.role !== "comment" || row.thread !== view.thread || !row.parent)
      continue;
    if (!children.has(row.parent)) children.set(row.parent, []);
    children.get(row.parent)!.push(row);
  }
  return (children.get(view.parent) || []).flatMap((row) => {
    const point = row.pin;
    if (!point || point.image !== view.image || point.name !== view.name)
      return [];
    const replies = children.get(row.id) || [];
    const done = replies.findLast((r) => r.resolved != null)?.resolved ?? false;
    return [
      { row, point, done, replies: replies.filter((r) => r.resolved == null) },
    ];
  });
}
