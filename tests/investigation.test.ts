import { test, expect } from "bun:test";
import { entry } from "../src/state";
import { readProposals, researchRequest, inPool } from "../src/investigation";
import { Workspace } from "../src/session";
import { blank, addChat } from "../src/state";
import type { SyncEvent } from "../sync/protocol";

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
  await first["pending"];
  expect(events.map((e) => e.kind)).toEqual(["investigation", "proposal"]);
  await other["receive"](other.client!, events);
  expect(other.p.chats[0].readonly).toBe(true);
  expect(other.p.entries[0].stage).toBe("Suggested");
  first.edit({ ...row, stage: "To do" });
  await first["pending"];
  expect(events[2].kind).toBe("entry");
  await other["receive"](other.client!, events);
  expect(other.p.entries.map((e) => e.stage)).toEqual(["To do"]);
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
