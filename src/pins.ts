import { readPart, objectPath, type ModelPart } from "./model-part";
import type { Message } from "./state";
import type { Attachment, Mark } from "./media";

export type Pin = { image: number; name: string } & (
  | { x: number; y: number; time?: never; object?: never }
  | { time: number; x?: never; y?: never; object?: never }
  | { object: ModelPart; time?: never; x?: never; y?: never }
);
export function timecode(seconds: number) {
  const units = Math.round(seconds * 100);
  return (
    Math.floor(units / 6000) +
    ":" +
    String(Math.floor(units / 100) % 60).padStart(2, "0") +
    "." +
    String(units % 100).padStart(2, "0")
  );
}
export function pinLabel(pin: Pin) {
  if (pin.object) return pin.object.label;
  return pin.time !== undefined
    ? timecode(pin.time)
    : Math.round(pin.x * 100) + "%, " + Math.round(pin.y * 100) + "%";
}
export function legacyTime(pin?: Pin) {
  return !pin || (pin.time === undefined && !pin.object)
    ? ""
    : "[" +
        pin.name.replace(/[\x00-\x1f]/g, " ").slice(-240) +
        " @ " +
        pinLabel(pin) +
        "]\n";
}
export function localNote(text: string, pin?: Pin) {
  const prefix = legacyTime(pin);
  return prefix && text.startsWith(prefix) ? text.slice(prefix.length) : text;
}
export function noteMark(pin: Pin, note: string): Mark {
  return {
    label: pinLabel(pin),
    note,
    ...(pin.object
      ? { object: pin.object, part: pin.object.label }
      : pin.time !== undefined
        ? { time: pin.time }
        : { x: pin.x, y: pin.y }),
  };
}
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
  const { x, y, name, image, time, object } = value as Pin;
  if (typeof name !== "string" || !Number.isSafeInteger(image) || image < 0)
    return;
  if (object !== undefined) {
    const part = readPart(object);
    if (
      part &&
      time === undefined &&
      x === undefined &&
      y === undefined &&
      /\.gl(?:b|tf)$/i.test(name)
    )
      return { name, image, object: part };
    return;
  }
  if (time !== undefined)
    return x === undefined &&
      y === undefined &&
      Number.isFinite(time) &&
      time >= 0 &&
      time <= Number.MAX_SAFE_INTEGER / 100
      ? { time, name, image }
      : undefined;
  if (
    ![x, y].every(
      (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1,
    )
  )
    return;
  return { x: x!, y: y!, name, image };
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
    ...(view.draft?.object
      ? [view.draft.object.digest, objectPath(view.draft.object)]
      : []),
    ...(view.draft?.time !== undefined ? [timecode(view.draft.time)] : []),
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
  return (children.get(view.parent) || [])
    .sort((a, b) => (a.pin?.time ?? -1) - (b.pin?.time ?? -1) || order(a, b))
    .flatMap((row) => {
      const point = row.pin;
      if (!point || point.image !== view.image || point.name !== view.name)
        return [];
      const replies = (children.get(row.id) || []).sort(order);
      const done =
        replies.findLast((r) => r.resolved != null)?.resolved ?? false;
      return [
        {
          row,
          point,
          done,
          replies: replies.filter((r) => r.resolved == null),
        },
      ];
    });
}
