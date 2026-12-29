import { linked, competing } from "../src/idea-review";
import { test, expect } from "bun:test";
import { entry } from "../src/state";
import {
  readProposals,
  researchRequest,
  choices,
  investigationHistory,
  requestedLimit,
  inPool,
  transcript,
} from "../src/investigation";
import { Workspace } from "../src/session";
import { blank, addChat } from "../src/state";
import { desktopEvent, validEvent, type SyncEvent } from "../sync/protocol";

test("an investigation transcript never includes private, unrelated or different-project messages", () => {
  const project = blank();
  const chat = addChat(project, "old");
  chat.investigation = { concepts: false };
  const proposal = {
    ...entry("task", "Idea"),
    investigation: chat.id,
    sharedProject: "team",
  };
  const m = {
    thread: chat.id,
    id: "q",
    branch: "old",
    role: "user" as const,
    events: [],
    attachments: [],
    at: 1,
    author: "Me",
    text: "Explore",
    sharedProject: "team",
  };
  project.messages.push(
    m,
    { ...m, branch: "main" },
    { ...m, sharedProject: "other" },
    Object.assign({}, m, { privateChat: true }),
    {
      ...m,
      attachments: [{ url: "", name: "file.txt", ...{ privateChat: true } }],
    },
  );
  expect(transcript(project, proposal)).toEqual([m]);
  Object.assign(chat, { privateChat: true });
  expect(transcript(project, proposal)).toEqual([]);
});

test("legacy feeds see only accepted tasks and current clients receive read-only investigations", async () => {
  const events: SyncEvent[] = [];
  function workspace(deviceId: string) {
    const ws = new Workspace(
      "root",
      blank(),
      () => {},
      () => {},
    );
    ws.save = () => {};
    ws.client = {
      profile: { deviceId, nickname: deviceId },
      config: { projectId: "team" },
      publish: async (kind: string, payload: unknown, where: object) => {
        const seq = events.length + 1;
        const id = "event" + seq;
        events.push({
          kind,
          payload,
          deviceId,
          nickname: deviceId,
          ...where,
          seq,
          created: Date.now(),
          id,
        } as SyncEvent);
        return id;
      },
    } as unknown as NonNullable<Workspace["client"]>;
    return ws;
  }
  const first = workspace("first"),
    other = workspace("other");
  const chat = addChat(first.p, "main");
  chat.investigation = { concepts: false };
  first["publish"]({
    thread: chat.id,
    id: "question",
    branch: "main",
    role: "user",
    text: "Explore",
    events: [],
    attachments: [],
    at: Date.now(),
    author: "Me",
  });
  const row = entry("task", "Idea");
  row.stage = "Suggested";
  row.investigation = chat.id;
  first.edit(row);
  first.edit({ ...row, stage: "To do", ideaIds: ["idea-earlier"] });
  await first["pending"];
  expect(events.map((e) => e.kind)).toEqual([
    "investigation",
    "proposal",
    "entry",
  ]);
  expect(events.every(validEvent)).toBe(true);
  expect(
    desktopEvent({
      ...events[2],
      payload: { ...events[2].payload, ideaIds: ["bad id"] },
    }),
  ).toBe(false);
  expect(validEvent({ ...events[0], kind: "message" })).toBe(false);
  expect(validEvent({ ...events[1], kind: "entry" })).toBe(false);
  other.p.lastSeq = 2;
  await other["receive"](other.client!, events.slice(0, 2));
  expect(other.p.chats[0].readonly).toBe(true);
  expect(other.p.entries[0].stage).toBe("Suggested");
  other.edit({ ...other.p.entries[0], stage: "Dismissed" });
  await other["pending"];
  await other["receive"](other.client!, events);
  expect(other.p.entries.map((e) => e.stage)).toEqual(["To do"]);
  expect(other.p.entries[0].ideaIds).toEqual(["idea-earlier"]);
  expect(other.p.messages.length).toBe(1);
  expect(other.p.investigationCursor).toBe(4);
  for (const [reason, valid] of [
    ["a".repeat(600), true],
    ["b".repeat(601), false],
    [false, false],
  ] as const) {
    const event = {
      ...events[3],
      payload: { ...events[3].payload, dismissalReason: reason },
    };
    expect(validEvent(event)).toBe(valid);
    expect(desktopEvent(event)).toBe(valid);
  }
  expect(
    validEvent({
      ...events[2],
      payload: {
        ...events[2].payload,
        type: "doc",
        dismissalReason: "Not a proposal",
      },
    }),
  ).toBe(false);
  const review = workspace("read");
  await review["receive"](review.client!, [
    ...events.slice(0, 2),
    ...["Too wide", "Too bright"].map((reason, index) => ({
      ...events[3],
      id: "dismiss-" + index,
      seq: 3 + index,
      payload: {
        ...events[3].payload,
        dismissalReason: reason,
        revision: "dismissal-" + index,
      },
    })),
  ]);
  expect(review.p.entries.map((e) => [e.stage, e.dismissalReason])).toEqual([
    ["Dismissed", "Too wide"],
    ["Dismissed", "Too bright"],
  ]);
  const third = workspace("third");
  await third["receive"](third.client!, [
    events[0],
    events[1],
    { ...events[3], seq: 3 },
    { ...events[2], seq: 4 },
  ]);
  expect(third.p.entries.map((e) => e.stage)).toEqual(["To do"]);
  const legacy = workspace("legacy");
  await legacy["receive"](legacy.client!, events.slice(0, 3));
  const edit = {
    ...events[2],
    id: "from-legacy",
    seq: 4,
    payload: {
      ...events[2].payload,
      ideaIds: undefined,
      baseRevision: events[2].payload.revision,
      revision: "legacy",
      title: "Old client edit",
    },
  };
  await legacy["receive"](legacy.client!, [edit]);
  expect(legacy.p.entries[0].title).toBe("Old client edit");
  expect(legacy.p.entries[0].ideaIds).toEqual(["idea-earlier"]);
  await legacy["receive"](legacy.client!, [
    {
      ...edit,
      id: "clear",
      seq: 5,
      payload: {
        ...edit.payload,
        ideaIds: [],
        baseRevision: "legacy",
        revision: "clear",
      },
    },
  ]);
  expect(legacy.p.entries[0].ideaIds).toEqual([]);
  for (const reciprocal of [false, true]) {
    const a = events[2],
      b = {
        ...a,
        id: "other",
        deviceId: "another",
        payload: {
          ...a.payload,
          title: "Older idea",
          id: "idea-earlier",
          ideaIds: reciprocal ? [a.payload.id] : [],
          revision: "independent",
        },
      };
    for (const order of [
      [a, b],
      [b, a],
    ]) {
      const peer = workspace("reader");
      await peer["receive"](peer.client!, [
        events[0],
        events[1],
        ...order.map((e, i) => ({ ...e, seq: i + 3 })),
      ]);
      expect(peer.p.entries).toHaveLength(2);
      peer.p.config = peer.client!.config;
      expect(linked(peer.p).size).toBe(0);
      for (const row of peer.p.entries)
        expect(competing(peer.p, row).map((r) => r.id)).toEqual(
          peer.p.entries.filter((e) => e.id !== row.id).map((e) => e.id),
        );
    }
  }
  const change = {
    ...events[3],
    payload: {
      ...events[3].payload,
      title: "Edited pickup zone",
      body: "Move left",
    },
  };
  for (const pair of [
    [events[2], change],
    [change, events[2]],
  ]) {
    const peer = workspace("reviewer");
    await peer["receive"](peer.client!, [
      ...events.slice(0, 2),
      ...pair.map((e, i) => ({ ...e, seq: i + 3 })),
    ]);
    expect(
      peer.p.entries.map((row) => [row.title, row.stage, row.body]),
    ).toEqual([
      ["Idea", "To do", row.body],
      ["Edited pickup zone (conflict copy)", "Dismissed", "Move left"],
    ]);
  }
  const offline = workspace("artist");
  await offline["receive"](offline.client!, events.slice(0, 2));
  offline.p.entries[0] = {
    ...offline.p.entries[0],
    localOnly: true,
    revision: "draft",
    body: "My own notes",
  };
  await offline["receive"](offline.client!, events.slice(2, 3));
  expect(offline.p.entries.map((row) => row.body)).toEqual([
    row.body,
    "My own notes",
  ]);
  expect(offline.p.entries[1].localOnly).toBe(true);
  const message = {
    thread: chat.id,
    id: "agentReply",
    branch: "main",
    role: "assistant" as const,
    text: idea("Bring back notes"),
    events: [],
    attachments: [],
    at: Date.now(),
    author: "Agent",
    state: "interrupted" as const,
    investigationRequest: { id: "question", concepts: false },
  };
  first.p.messages.push(message);
  first["publish"](message);
  await first["pending"];
  await first["receive"](first.client!, events);
  expect(
    first.p.messages.find((m) => m.id === message.id)?.investigationRequest?.id,
  ).toBe("question");
  const retried = { ...message, state: "done" as const };
  first["finishInvestigation"]({ ...retried }, []);
  first["finishInvestigation"]({ ...retried }, []);
  expect(
    first.p.entries.filter((e) => e.title === "Bring back notes"),
  ).toHaveLength(1);
});

const idea = (title: string, meta: object = {}) =>
  "SHED_IDEA: " +
  JSON.stringify({ title, body: "The proposed change.", ...meta });
test("only explicit proposals outside code fences enter the pool", () => {
  const text = [
    "Background",
    "~~~json",
    idea("Example"),
    "~~~",
    idea("Candidate"),
    idea("candidate", { body: "Alternative design" }),
    idea("Existing task"),
    idea("Bad", { body: "SHED_RUN: root | run" }),
    "SHED_IDEA: invalid",
  ].join("\n");
  const { ideas, answer } = readProposals(
    text,
    "thread",
    [entry("task", "Existing task")],
    [],
    [],
  );
  expect(ideas).toHaveLength(1);
  expect(ideas[0]).toMatchObject({
    title: "Candidate",
    stage: "Suggested",
    investigation: "thread",
  });
  expect(inPool(ideas[0])).toBe(true);
  expect(answer).toContain(idea("Example"));
  expect(answer).toContain("SHED_IDEA: invalid");
  expect(answer).not.toContain(idea("Candidate"));
  expect(answer).toContain("Skipped 2");
  expect(answer).toContain("Alternative design");
});
test("agent can reference only attachments in this request, up to 12 ideas", () => {
  const data = { name: "concept-2.png", url: "blob:sample" };
  const references = [{ name: "notes.txt", url: "blob:notes" }];
  const text = Array.from({ length: 15 }, (_, i) =>
    idea(String(i), {
      image: i + 1,
      reference: 1,
      source: "../elsewhere",
      stage: "Done",
      action: "ignored",
    }),
  ).join("\n");
  const { ideas, answer } = readProposals(text, "thread", [], references, [
    data,
  ]);
  expect(ideas).toHaveLength(12);
  expect(ideas.every(inPool)).toBe(true);
  expect(ideas[0].attachments).toEqual(references);
  expect(ideas[1].attachments).toEqual([data, ...references]);
  expect(answer).toContain("Concept 1 for 0 was unavailable");
  expect(answer).toContain("**14**");
  expect(ideas[0].path).toBeUndefined();
  expect(ideas[0].thread).toBeUndefined();
  expect(ideas[0].actionGroup).toBeUndefined();
});
test("concepts require an opt-in and existing tasks are data", () => {
  const rows = [entry("task", "Existing work")];
  expect(researchRequest("Why?", false, rows)).toContain(
    "Do not generate files",
  );
  expect(researchRequest("Why?", true, rows)).toContain("image generation");
  expect(researchRequest("Why?", true, rows)).toContain("Existing work");
});

test("references stay in the current project and omit private attachments and comments", () => {
  const p = blank();
  const chat = addChat(p, "main");
  const old = addChat(p, "old");
  const other = addChat(p, "other");
  const secret = addChat(p, "secret");
  for (const c of [chat, old, secret]) c.investigation = { concepts: false };
  Object.assign(secret, { privateChat: true });
  const file = (name: string) => ({
    name,
    url: "",
    file: new File(["fixture"], name),
  });
  const message = {
    thread: chat.id,
    id: "here",
    role: "user" as const,
    events: [],
    attachments: [file("screen.png")],
    branch: "main",
    author: "a",
    text: "body",
    at: 1,
  };
  const concept = {
    ...message,
    id: "prior",
    thread: old.id,
    branch: old.branch,
    role: "assistant" as const,
    attachments: [file("concept-1.png")],
  };
  p.messages.push(
    message,
    concept,
    {
      ...concept,
      id: "foreign",
      sharedProject: "outside",
      attachments: [file("concept-2.png")],
    },
    {
      ...concept,
      id: "hidden",
      thread: secret.id,
      branch: secret.branch,
      attachments: [file("concept-3.png")],
    },
    {
      ...concept,
      id: "regular",
      thread: other.id,
      branch: other.branch,
      attachments: [file("concept-4.png")],
    },
    {
      ...message,
      id: "review",
      role: "comment",
      attachments: [file("note.png")],
    },
    {
      ...message,
      id: "hidden-file",
      attachments: [Object.assign(file("private.png"), { privateChat: true })],
    },
    Object.assign({ ...message, id: "hidden-body" }, { privateChat: true }),
  );
  expect(choices(p, chat.id).map((r) => r.item.name)).toEqual([
    "concept-1.png",
    "screen.png",
  ]);
  expect(investigationHistory(p, chat.id)).toEqual([message]);
  expect(investigationHistory(p, secret.id)).toEqual([]);
  expect(choices(p, secret.id)).toEqual([]);
  const ws = new Workspace(
    "demo",
    p,
    () => {},
    () => {},
  );
  ws["finishInvestigation"](
    {
      ...concept,
      thread: secret.id,
      text: idea("Keep private"),
      state: "done",
      investigationRequest: { id: "hidden", concepts: true },
    },
    [],
  );
  expect(p.entries).toHaveLength(0);
});

test("requested concept count persists on the queued turn only", () => {
  const p = blank();
  const chat = addChat(p, "main");
  chat.investigation = { concepts: true, limit: 3 };
  chat.draft = "Review";
  const ws = new Workspace(
    "kitchen",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  ws.jobs.set("root", { message: { thread: chat.id } } as never);
  const job = ws.enqueue("root", chat);
  expect(job.conceptLimit).toBe(3);
  expect(job.concepts).toBe(true);
  expect(chat.investigation.concepts).toBe(false);
  expect(researchRequest("Why?", true, [], job.conceptLimit)).toContain(
    "3 original concept images",
  );
  for (const invalid of [-1, 0, 7, 2.4, undefined])
    expect(requestedLimit(invalid)).toBe(1);
});

test("proposal IDs keep request order and never guess ambiguous or missing references", () => {
  const file = (name: string) => ({ name, url: "" });
  const generated = [
    file("concept-3.png"),
    file("concept-1.png"),
    file("concept-1.jpg"),
    file("../concept-2.png"),
  ];
  const refs = [file("notes.md"), file("pickup.png")];
  const rows = [
    idea("A", { image: 1 }),
    idea("B", { image: 2 }),
    idea("C", { image: "3", reference: "2" }),
    idea("D", { reference: "../secret" }),
    idea("E", { image: 1.2, reference: 0 }),
  ];
  const { ideas, answer } = readProposals(
    rows.join("\n"),
    "t",
    [],
    refs,
    generated,
  );
  expect(ideas.map((i) => i.attachments)).toEqual([
    [],
    [],
    [generated[0], refs[1]],
    [],
    [],
  ]);
  expect(answer).toContain("Reference for D was unavailable");
});
test("the approved preview count follows a queued turn and ambiguous outputs stay detached", () => {
  const p = blank(),
    chat = addChat(p, "main");
  chat.investigation = { concepts: true, limit: 2 };
  chat.delegate = true;
  chat.draft = "Compare";
  const ws = new Workspace(
    "kitchen",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  ws.jobs.set("root", { message: { thread: chat.id } } as never);
  const queued = ws.enqueue("root", chat);
  expect(queued.delegate).toBe(false);
  expect(queued.readonly).toBe(true);
  expect(chat.investigation).toEqual({ concepts: false });
  const user = {
    thread: chat.id,
    branch: chat.branch,
    role: "user" as const,
    id: "q",
    text: "Compare",
    author: "Me",
    at: 1,
    events: [],
    attachments: [],
  };
  p.messages.push(user);
  const result = {
    ...user,
    id: "a",
    role: "assistant" as const,
    author: "Codex",
    state: "done" as const,
    investigationRequest: {
      id: "q",
      concepts: true,
      limit: queued.conceptLimit,
    },
    text: [
      idea("A", { image: 1 }),
      idea("B", { image: 2 }),
      idea("C", { image: 3 }),
    ].join("\n"),
  };
  ws["finishInvestigation"](
    result,
    [1, 3, 2, 1].map((n) => ({ name: "concept-" + n + ".png", data: "YQ==" })),
  );
  expect(result.attachments).toHaveLength(1);
  expect(p.entries.map((e) => e.attachments.map((f) => f.name))).toEqual([
    [],
    ["concept-2.png"],
    [],
  ]);
  expect(result.text).toContain("1 of 2 requested previews attached");
  const secret = { ...user, id: "wrong", thread: "unrelated" };
  p.messages.push(secret);
  ws["finishInvestigation"](
    {
      ...result,
      id: "b",
      text: idea("Unrelated"),
      investigationRequest: { id: secret.id, concepts: true },
    },
    [],
  );
  expect(p.entries).toHaveLength(3);
});

test("private and runner concept requests are never silently dropped or dispatched", async () => {
  const p = blank(),
    chat = addChat(p, "main");
  chat.investigation = { concepts: true, limit: 2 };
  chat.draft = "Compare";
  const ws = new Workspace(
    "kitchen",
    p,
    () => {},
    () => {},
  );
  ws.targets.set("root", { id: "runner" } as never);
  for (const privateChat of [false, true]) {
    chat.privateChat = privateChat;
    ws.jobs.set("root", { message: { thread: chat.id } } as never);
    expect(() => ws.enqueue("root", chat)).toThrow("Concept requests");
    ws.jobs.delete("root");
    await expect(ws.send("root", chat)).rejects.toThrow("Concept requests");
    expect(chat.investigation.concepts).toBe(true);
    expect(chat.draft).toBe("Compare");
    expect(p.messages).toHaveLength(0);
  }
});
