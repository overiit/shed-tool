import { test, expect } from "bun:test";
import { readFeedback, requestsFor, question } from "../src/feedback";
import { type Message, blank, addChat } from "../src/state";
import { Workspace } from "../src/session";
const source: Message = {
  role: "assistant",
  id: "a",
  text: "Scene",
  thread: "design",
  branch: "kitchen",
  author: "Claude",
  at: 1,
  events: [],
  attachments: [],
  sharedProject: "team",
};
const note: Message = {
  ...source,
  id: "b",
  role: "comment",
  author: "Ali",
  parent: source.id,
  text: "Feedback requested: Can you see the timer?",
  feedback: "requested",
};
const close: Message = {
  ...note,
  id: "c",
  feedback: { close: note.id },
  text: "Feedback closed",
};
test("feedback closes by id even if delivery is out of order", () => {
  expect(requestsFor([close, note, source])).toEqual([]);
  const second = { ...note, id: "another" };
  expect(
    requestsFor([source, note, second, close]).map((x) => x.request.id),
  ).toEqual(["another"]);
  expect(question(note)).toBe("Can you see the timer?");
});
test("private, missing and cross-thread parents cannot advertise a review", () => {
  for (const item of [
    { ...source, privateChat: true },
    { ...source, id: "other" },
    { ...source, thread: "other" },
    { ...source, branch: "other" },
  ])
    expect(requestsFor([item, note])).toEqual([]);
  expect(
    requestsFor([source, note, { ...close, thread: "other" }]),
  ).toHaveLength(1);
  expect(readFeedback({ close: "" })).toBeUndefined();
  expect(readFeedback({ close: "a".repeat(129) })).toBeUndefined();
  expect(readFeedback({ close: "a", extra: 123 })).toEqual({ close: "a" });
});
test("requests require a shared source and matching connected project", () => {
  const p = blank();
  const chat = addChat(p, "kitchen");
  const ws = new Workspace(
    "kitchen",
    p,
    () => {},
    () => {},
  );
  p.messages.push({ ...source, thread: chat.id });
  const ask = () =>
    ws.postComment(chat, source.id, "Check", [], { feedback: "requested" });
  expect(ask()).toBe(false);
  ws.client = { config: { projectId: "unrelated" } } as typeof ws.client;
  expect(ask()).toBe(false);
  ws.client!.config.projectId = "team";
  chat.privateChat = true;
  expect(ask()).toBe(false);
  expect(p.messages).toHaveLength(1);
});
