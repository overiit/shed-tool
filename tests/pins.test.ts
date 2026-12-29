import { expect, test } from "bun:test";
import { readPin, pinsFor, slot, imageFor } from "../src/pins";
import type { Message } from "../src/state";

const view = { parent: "screen", thread: "root", image: 2, name: "dish.png" };
const pin = { x: 0, y: 1, name: view.name, image: view.image };
test("sync validates normalized pin coordinates", () => {
  expect(readPin({ ...pin, extra: "ignore" })).toEqual(pin);
  for (const sample of [
    null,
    {},
    0,
    { ...pin, x: 3 },
    { ...pin, y: NaN },
    { ...pin, name: [] },
    { ...pin, image: -1 },
  ])
    expect(readPin(sample)).toBeUndefined();
});
test("pins, replies and completion stay on their image and chat", () => {
  const comment = { thread: view.thread, role: "comment" };
  const rows = [
    { ...comment, parent: view.parent, id: "pin", pin },
    {
      ...comment,
      parent: view.parent,
      id: "another",
      pin: { ...pin, image: 1 },
    },
    {
      ...comment,
      parent: view.parent,
      id: "new",
      pin: { ...pin, name: "other.png" },
    },
    { ...comment, parent: view.parent, id: "secret", pin, thread: "private" },
    { ...comment, parent: "pin", id: "answer" },
    { ...comment, parent: "pin", resolved: true },
    { ...comment, parent: "pin", thread: "private", resolved: false },
    { ...comment, parent: "pin", thread: "private", id: "hidden" },
  ] as Message[];
  const entries = pinsFor(rows, view);
  expect(entries).toHaveLength(1);
  expect(entries[0].done).toBe(true);
  expect(entries[0].replies.map((x) => x.id)).toEqual(["answer"]);
  const item = { url: "", name: view.name, sharedIndex: 2 };
  const msg = { attachments: [item] } as unknown as Message;
  expect(slot(msg, item)).toBe(0);
  expect(slot(Object.assign(msg, { senderKey: "test" }), item)).toBe(2);
  expect(imageFor(msg, { ...view, image: 3 })).toBe(item);
  Object.assign(item, { originalSlot: 3 });
  expect(slot(msg, item)).toBe(3);
  expect(imageFor(msg, view)).toBeUndefined();
  expect(imageFor(msg, { ...view, image: 3 })).toBe(item);
});
test("simultaneous resolution changes converge independent of delivery order", () => {
  const comment = { thread: view.thread, role: "comment", at: 500 };
  const rows = [
    { ...comment, parent: view.parent, id: "pin", pin },
    { ...comment, parent: "pin", id: "a", resolved: true },
    { ...comment, parent: "pin", id: "b", resolved: false },
    { ...comment, parent: "pin", id: "z", resolved: true, at: 400 },
  ] as Message[];
  expect(pinsFor(rows, view)[0].done).toBe(false);
  expect(pinsFor(rows.reverse(), view)[0].done).toBe(false);
});
