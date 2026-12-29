import { test, expect } from "bun:test";
import {
  readFeedback,
  requestsFor,
  question,
  prepareReview,
  testFor,
  shareResult,
  resultText,
} from "../src/feedback";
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

const run = {
  approved: true as const,
  branch: "kitchen",
  remote: false,
  shared: true,
  tracking: "refs/remotes/origin/kitchen",
  sha: "f".repeat(40),
};
function setup() {
  const p = blank();
  const chat = addChat(p, "kitchen");
  const ws = new Workspace(
    "kitchen",
    p,
    () => {},
    () => {},
  );
  p.messages.push({ ...source, thread: chat.id });
  const request = { ...note, thread: chat.id };
  p.messages.push(request);
  ws.client = { config: { projectId: "team" } } as typeof ws.client;
  p.config = ws.client!.config;
  ws["caughtUp"] = ws.client;
  ws.status = "Connected";
  return { ws, chat, request, p };
}
test("a result must reference a specific request, source and valid full revision", () => {
  const report = {
    request: note.id,
    tested: run.sha,
    verdict: "Pass" as const,
  };
  const message = {
    ...note,
    id: "result",
    text: resultText(report),
    feedback: report,
  };
  expect(readFeedback({ ...report, log: "secret" })).toEqual(report);
  for (const invalid of [
    { ...report, verdict: "running" },
    { ...report, tested: "abc" },
    { ...report, close: note.id },
    { ...report, tested: "0".repeat(40) },
  ])
    expect(readFeedback(invalid)).toBeUndefined();
  expect(requestsFor([message, note, source])[0].summary).toEqual({
    tested: run.sha,
    text: note.author + " / Pass / ffffffff",
  });
  for (const change of [
    { parent: "other" },
    { thread: "other" },
    { text: "Edited" },
    { privateChat: true },
    { branch: "dev" },
  ])
    expect(
      requestsFor([note, source, { ...message, ...change }])[0].summary,
    ).toBeUndefined();
});
test("launch is local to the connected team and cannot count future requests or private chats", () => {
  const { ws, chat, p, request } = setup();
  for (const change of [
    { shared: false },
    { tracking: undefined },
    { branch: "main" },
    { sha: "0".repeat(40) },
  ])
    expect(prepareReview(ws, { ...run, ...change })).toBeUndefined();
  chat.privateChat = true;
  expect(prepareReview(ws, run)).toBeUndefined();
  chat.privateChat = false;
  const started = prepareReview(ws, run);
  expect(testFor(ws, request)).toBeUndefined();
  const late = { ...request, id: "other" };
  p.messages.push(late);
  started!.started();
  expect(testFor(ws, request)?.sha).toBe(run.sha);
  expect(testFor(ws, late)).toBeUndefined();
  ws.client = { ...ws.client } as typeof ws.client;
  expect(testFor(ws, request)).toBeUndefined();
});
test("a new launch, closure or private switch invalidates an open confirmation", async () => {
  for (const why of ["launch", "close", "private", "offline", "changed"]) {
    const { ws, request, p, chat } = setup();
    let called = false;
    ws.postComment = () => {
      called = true;
      return false;
    };
    prepareReview(ws, run)!.started();
    await shareResult(ws, request, "Pass", async () => {
      if (why === "launch")
        prepareReview(ws, { ...run, sha: "a".repeat(40) })!.started();
      if (why === "close") p.messages.push({ ...close, thread: chat.id });
      if (why === "private") chat.privateChat = true;
      if (why === "offline") ws.status = "Offline";
      if (why === "changed") request.text = "Changed";
      return true;
    });
    expect(called).toBe(false);
  }
});

test("conflicting reports stay visible in a consistent order across peers", () => {
  const make = (
    verdict: "Pass" | "Needs work",
    id: string,
    at: number,
    tested = run.sha,
  ) => {
    const feedback = { verdict, request: note.id, tested };
    return { ...note, id, at, feedback, text: resultText(feedback) };
  };
  const rows = [
    note,
    source,
    make("Pass", "one", 2),
    make("Needs work", "two", 2),
    make("Pass", "old", 1, "a".repeat(40)),
  ];
  const summary = requestsFor(rows)[0].summary!;
  expect(summary.text).toContain("1 Pass / 1 Needs work");
  expect(summary.text).toContain("more versions");
  expect(requestsFor(rows.reverse())[0].summary).toEqual(summary);
});
test("a stopped preview keeps its exit status without reporting a failure", () => {
  const { ws, request } = setup();
  const ticket = prepareReview(ws, run)!;
  ticket.started();
  ticket.exited(1, true);
  expect(testFor(ws, request)).toMatchObject({
    sha: run.sha,
    exit: 1,
    stopped: true,
  });
});
test("failed replacement does not discard an earlier start or claim its new SHA", () => {
  const { ws, request } = setup();
  const ticket = prepareReview(ws, run)!;
  ticket.started();
  ticket.exited(2);
  prepareReview(ws, { ...run, sha: "a".repeat(40) })!.exited(1);
  expect(testFor(ws, request)).toMatchObject({ sha: run.sha, exit: 2 });
});
