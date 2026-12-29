import { modelPeers } from "./model-peers";
import { chipsForThread } from "../src/context";
import { modelDigest, objectPath, verifyModel } from "../src/model-part";
import { expect, test } from "bun:test";
import {
  noteMark,
  localNote,
  legacyTime,
  draftKey,
  timecode,
  readPin,
  pinsFor,
  slot,
  imageFor,
} from "../src/pins";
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

test("media notes keep precise times and reject mixed coordinates", () => {
  const p = { image: 0, name: "clip.webm", time: 0 };
  expect(readPin(p)).toEqual(p);
  expect(noteMark(p, "start")).toEqual({
    time: 0,
    label: "0:00.00",
    note: "start",
  });
  expect(noteMark({ ...p, time: 1.0348 }, "start").time).toBe(1.0348);
  expect(timecode(59.999)).toBe("1:00.00");
  expect(timecode(3721.23)).toBe("62:01.23");
  for (const time of [-1, NaN, Infinity, "1", null])
    expect(readPin({ ...p, time })).toBeUndefined();
  expect(readPin({ ...p, x: 0.3, y: 0.1 })).toBeUndefined();
});

test("timed drafts keep separate moments and timeline order matches discussion", () => {
  const a = { image: view.image, name: "tray.wav", time: 2.5 };
  const b = { ...a, time: 0 };
  const media = { ...view, name: a.name };
  expect(draftKey({ ...media, draft: a })).not.toBe(
    draftKey({ ...media, draft: b }),
  );
  expect(draftKey({ ...media, draft: a })).toBe(
    draftKey({ ...media, draft: { ...a, time: 2.500001 } }),
  );
  const comment = { thread: view.thread, role: "comment", parent: view.parent };
  const rows = [
    { ...comment, at: 1, id: "later", pin: a },
    { ...comment, at: 3, id: "earlier", pin: b },
  ] as Message[];
  expect(pinsFor(rows, media).map((e) => e.row.id)).toEqual([
    "earlier",
    "later",
  ]);
});
test("legacy recipients keep a readable timestamp when pin data is omitted", () => {
  const pin = { name: "tray.wav", image: 1, time: 1.75 };
  const wire = { text: legacyTime(pin) + "Review fade", pin };
  const legacy = JSON.parse(JSON.stringify({ ...wire, pin: undefined }));
  expect(legacy.text).toBe("[tray.wav @ 0:01.75]\nReview fade");
  expect(localNote(legacy.text, readPin(legacy.pin))).toBe(legacy.text);
  expect(localNote(wire.text, readPin(wire.pin))).toBe("Review fade");
});

test("model notes validate the scene path and distinguish instances", async () => {
  const file = new File(["demo"], "tray.glb");
  const digest = await modelDigest(await file.arrayBuffer());
  const part = { path: "scene/0/1", digest, label: "Tray #2", instance: 0 };
  const pin = { image: 0, name: file.name, object: part };
  expect(readPin(pin)).toEqual(pin);
  expect(noteMark(pin, "test").part).toBe("Tray #2");
  expect(objectPath(part)).toBe("scene/0/1/instance/0");
  expect(draftKey({ ...view, draft: pin })).not.toBe(
    draftKey({ ...view, draft: { ...pin, object: { ...part, instance: 1 } } }),
  );
  for (const invalid of [
    { ...pin, time: 0 },
    { ...pin, y: 1 },
    { ...pin, name: "other.png" },
    ...[
      { path: "scene/../1" },
      { path: "scene/01/2" },
      { instance: -1 },
      { instance: 0.1 },
      { label: "a\nb" },
      { digest: "other" },
    ].map((value) => ({ ...pin, object: { ...part, ...value } })),
  ])
    expect(readPin(invalid)).toBeUndefined();
  const item = { url: "", name: file.name, file };
  expect(await verifyModel(item, part)).toBe(file);
  await expect(
    verifyModel({ ...item, file: new File(["new"], file.name) }, part),
  ).rejects.toThrow("model changed");
});

test("object notes sync both ways without redistributing the model", async () => {
  const { alice, bob, chat, source, events } = modelPeers();
  const object = { label: "Cup #3", path: "scene/0/2", digest: "1".repeat(64) };
  const pin = { image: 0, name: "counter.glb", object };
  const note = alice.postComment(chat, source.id, "Adjust base", [], { pin });
  if (!note) throw Error("Note missing");
  await alice["pending"];
  expect(events).toHaveLength(2);
  await bob["receive"](bob.client!, events);
  const view = { thread: chat.id, parent: source.id, ...pin };
  const shared = bob.p.chats.find((c) => c.id === chat.id)!;
  const [entry] = pinsFor(bob.p.messages, view);
  expect(entry.point).toEqual(pin);
  expect(entry.row.text).toBe("Adjust base");
  expect(shared.attachments).toHaveLength(0);
  bob.postComment(shared, note.id, "Keep the rim.");
  bob.postComment(shared, note.id, "Marked done", [], { resolved: true });
  await bob["pending"];
  await alice["receive"](alice.client!, events);
  const [review] = pinsFor(alice.p.messages, view);
  expect(review.done).toBe(true);
  expect(review.replies[0].author).toBe("Bob");
  expect(chat.attachments).toHaveLength(0);
  const chips = chipsForThread(chat, [
    {
      ...note,
      attachments: [
        { name: pin.name, url: "", mark: noteMark(pin, note.text) },
      ],
    },
  ]);
  expect(await chips[0].file!.text()).toContain(object.path);
  expect(events).toHaveLength(4);
});
