import { profileFor } from "../src/projects";
import { Workspace } from "../src/session";
import { test, expect } from "bun:test";
import { blank, entry, addChat } from "../src/state";
import {
  assemble,
  ideaOption,
  ideaDraft,
  available,
  duplicate,
  dismissedIdeas,
  likelyMatch,
  photoEvidence,
} from "../src/idea-review";
import { proposed } from "../src/investigation";

test("title comparisons suggest, but never silently accept, similar work", () => {
  const p = blank();
  const idea = { ...entry("task", "Mark the pickup zone"), stage: proposed };
  p.entries.push(idea);
  expect(likelyMatch(idea.title, "Highlight the pickup zone")).toBe(true);
  expect(likelyMatch(idea.title, "Mark the end of day")).toBe(false);
  expect(likelyMatch("Add timer", "Add clock")).toBe(false);
  expect(duplicate(p, idea)).toBeUndefined();
  const task = entry("task", "MARK the pickup-zone!");
  p.entries.push(
    { ...task, deleted: true },
    { ...task, sharedProject: "team" },
    { ...task, type: "doc" },
  );
  expect(duplicate(p, idea)).toBeUndefined();
  p.entries.push(task);
  expect(duplicate(p, idea)).toBe(task);
  expect(idea.stage).toBe(proposed);
});

test("one task preserves photos, marks, source ids, stage and thread", () => {
  const p = blank();
  const file = new File(["data"], "photo.png");
  const item = { name: file.name, file, url: "blob:first" };
  const first = {
    ...entry("task", "Ring a bell", "Give an audio cue"),
    stage: proposed,
    investigation: "review1",
    attachments: [item],
  };
  const second = {
    ...entry("task", "Mark the tile", "Tint the floor"),
    stage: proposed,
    investigation: "review2",
    attachments: [item, { ...item, file: new File(["new"], file.name) }],
  };
  const task = {
    ...entry("task", "Explain pickup"),
    thread: "working",
    stage: "Review",
  };
  const photo = {
    ...item,
    mark: { x: 0.5, y: 0.6, label: "50%, 60%", note: "Counter too dark" },
  };
  const reviewed = assemble(
    task,
    [first, second],
    [
      {
        id: "mark",
        label: photo.mark.label,
        description: photo.mark.note,
        item: photo,
      },
    ],
    task.title,
  );
  expect(reviewed.thread).toBe(task.thread);
  expect(reviewed.stage).toBe(task.stage);
  expect(reviewed.attachments).toHaveLength(3);
  expect(reviewed.body).toContain(first.body);
  expect(reviewed.body).toContain(second.body);
  expect(reviewed.body).toContain("Counter too dark");
  expect(reviewed.ideaIds).toEqual([first.id, second.id]);
  p.entries.push(first, second, reviewed);
  expect(available(p)).toEqual([reviewed]);
  reviewed.deleted = true;
  expect(available(p)).toEqual([first, second]);
  expect(first.attachments).toHaveLength(1);
  const fresh = assemble(first, [first, second], [], "Combined");
  expect(fresh.ideaIds).toEqual([second.id]);
  expect(fresh.stage).toBe("To do");
  expect(fresh.investigation).toBe("review1");
  expect(assemble(second, [second], [], second.title, true).stage).toBe(
    proposed,
  );
  expect(() =>
    assemble(
      { ...first, attachments: Array(129).fill(item) },
      [],
      [],
      first.title,
    ),
  ).toThrow();
});

test("only notes from this project's visible messages can be included", () => {
  const p = blank();
  const chat = addChat(p, "main");
  const file = {
    name: "kitchen.png",
    url: "blob:1",
    mark: { x: 0.4, y: 0.3, label: "40%, 30%", note: "Check light" },
  };
  const m = {
    id: "public",
    author: "owner",
    role: "user" as const,
    events: [],
    attachments: [file],
    thread: chat.id,
    branch: "main",
    at: 1,
    text: "",
  };
  p.messages.push(
    m,
    { ...m, id: "foreign", sharedProject: "other" },
    Object.assign({ ...m, id: "secret" }, { privateChat: true }),
    {
      ...m,
      id: "asset",
      attachments: [Object.assign({ ...file }, { privateChat: true })],
    },
  );
  const comment = {
    ...m,
    id: "note",
    role: "comment" as const,
    parent: m.id,
    attachments: [],
    text: "Counter",
    pin: { name: file.name, image: 0, x: 0, y: 0.6 },
  };
  p.messages.push(comment);
  expect(photoEvidence(p).map((e) => e.description)).toEqual([
    "Check light",
    "Counter",
  ]);
  Object.assign(chat, { privateChat: true });
  expect(photoEvidence(p)).toEqual([]);
});

test("done tasks permit follow-ups and evidence is idempotent by revision", () => {
  const p = blank();
  const task = { ...entry("task", "Ring a bell"), stage: "Done" };
  const idea = { ...entry("task", task.title), stage: proposed };
  p.entries.push(task, idea);
  expect(duplicate(p, idea)).toBeUndefined();
  const doc = entry("doc", "Counter", "First draft");
  const item = {
    url: "",
    name: "Counter.md",
    file: new File([doc.body], "Counter.md"),
  };
  const evidence = {
    id: "doc/1/rev1",
    label: doc.title,
    description: doc.body,
    doc,
    item,
  };
  const prior = assemble(idea, [idea], [evidence], idea.title, true);
  const repeated = assemble(
    prior,
    [prior],
    [
      {
        ...evidence,
        item: { ...item, file: new File([doc.body], "Counter.md") },
      },
    ],
    idea.title,
    true,
  );
  expect(repeated.body).toBe(prior.body);
  expect(repeated.attachments).toHaveLength(1);
  const updated = assemble(
    repeated,
    [repeated],
    [
      {
        ...evidence,
        id: "doc/1/rev2",
        item: { ...item, file: new File(["edited"], "Counter.md") },
      },
    ],
    idea.title,
    true,
  );
  expect(updated.attachments).toHaveLength(2);
  expect(() =>
    assemble({ ...task, body: "x".repeat(1024 * 1024) }, [], [], task.title),
  ).toThrow();
  expect(() =>
    assemble(
      { ...task, ideaIds: Array.from({ length: 129 }, (_, i) => String(i)) },
      [],
      [],
      task.title,
    ),
  ).toThrow();
});

test("a missing photo remains linked to its source and target after a partial merge", () => {
  const ws = new Workspace(
    "demo",
    blank(),
    () => {},
    () => {},
  );
  ws.save = () => {};
  const source = {
    ...entry("task", "Counter"),
    stage: proposed,
    incoming: { files: [{ name: "counter.png" }], skipped: true },
  };
  const target = {
    ...entry("task", "Counter details"),
    incoming: { files: [{ name: "counter.md" }], skipped: true },
  };
  ws.p.entries.push(source, target);
  const copy = assemble(ws.entryDraft(target), [source], [], target.title);
  ws.edit(copy);
  expect(ws.missingCount(source)).toBe(1);
  expect(ws.missingCount(target)).toBe(1);
  expect(ws.p.entries[1].ideaIds).toEqual([source.id]);
  expect(available(ws.p)).toEqual([target]);
});

test("an idea draft carries only selected text and the reviewed image", async () => {
  const p = blank();
  const source = addChat(p, "main");
  source.investigation = { concepts: true };
  const image = new File(["selected"], "concept-1.png", { type: "image/png" });
  const files = [
    {
      name: image.name,
      file: image,
      url: "blob:first",
      source: "internal/game.png",
      mark: { x: 1, y: 1, label: "private-note", note: "hidden" },
    },
    {
      name: "plan.txt",
      file: new File(["secret"], "plan.txt"),
      url: "blob:second",
    },
  ];
  const row = {
    ...entry("task", "Keep orders visible", "Try a smaller order slip."),
    stage: proposed,
    investigation: source.id,
    attachments: files,
  };
  p.entries.push(row);
  const option = ideaOption(row);
  expect(option.images).toHaveLength(1);
  const draft = ideaDraft(p, option, option.images[0])!;
  expect(draft.text).toContain(row.title);
  expect(draft.text).toContain(row.body);
  expect(await draft.image!.text()).toBe("selected");
  expect(draft.image!.name).toBe("reference.png");
  expect(draft.image).not.toBe(image);
  expect(ideaDraft(p, option, files[1])).toBeUndefined();
  expect(ideaDraft(p, option)?.image).toBeUndefined();
  source.privateChat = true;
  expect(draft.valid()).toBe(false);
  expect(ideaDraft(p, option)).toBeUndefined();
  source.privateChat = false;
  Object.assign(files[1], { privateChat: true });
  expect(draft.valid()).toBe(false);
  Object.assign(files[1], { privateChat: false });
  expect(draft.valid()).toBe(true);
  files[0].file = new File(["changed"], "concept-1.png");
  expect(draft.valid()).toBe(false);
  files[0].file = image;
  expect(draft.valid()).toBe(true);
  row.stage = "To do";
  expect(draft.valid()).toBe(false);
  row.stage = proposed;
  Object.assign(row, { sharedProject: "other" });
  expect(draft.valid()).toBe(false);
});

test("opening a shared checkout keeps earlier suggestions on its local profile", () => {
  const path = "/studio";
  const config = {
    url: "https://studio.example.com",
    key: "test",
    nickname: "Sam",
    projectId: "team",
  };
  const local = blank();
  const idea = { ...entry("task", "Compare toolbar layouts"), stage: proposed };
  local.entries.push(idea);
  const localId = profileFor(path, undefined, []);
  const teamId = profileFor(path, config, [{ path, id: localId }]);
  expect(localId).not.toBe(teamId);
  const option = ideaOption(idea);
  expect(ideaDraft(local, option)).toBeDefined();
  const team = { ...blank(), config, entries: [idea] };
  expect(available(team)).toEqual([]);
  expect(profileFor(path, config, [], config)).toBe(path);
  const legacy = { ...local, config };
  expect(available(legacy)).toEqual([]);
  expect(ideaDraft(legacy, option)).toBeUndefined();
  expect(ideaDraft(team, option)).toBeUndefined();
  expect(available(local)).toEqual([idea]);
});

test("dismissed evidence is scoped to the current project and includes only approved visual types", () => {
  const p = blank();
  const source = addChat(p, "main");
  source.investigation = { concepts: false };
  const image = (name: string) => ({
    name,
    file: new File(["picture"], name, { type: "image/png" }),
    url: "blob:pic",
  });
  const row = {
    ...entry("task", "Reduce contrast", "Other details"),
    investigation: source.id,
    stage: "Dismissed",
    dismissalReason: "Hard to read",
    attachments: [
      image("reference.png"),
      image("concept-1.png"),
      image("concept-9.png"),
    ],
  };
  p.entries.push(
    row,
    { ...row, id: "linked", sharedProject: "team" },
    { ...row, id: "deleted", deleted: true },
    {
      ...row,
      id: "restricted",
      attachments: [
        Object.assign(image("concept-3.png"), { privateChat: true }),
      ],
    },
  );
  const result = dismissedIdeas(p);
  expect(result).toHaveLength(1);
  expect(result[0].images.map((i) => i.item.name)).toEqual(["concept-1.png"]);
  expect(result[0].text).toBe(
    "Dismissed suggestion: Reduce contrast\nReason: Hard to read",
  );
  source.privateChat = true;
  expect(dismissedIdeas(p)).toEqual([]);
  source.privateChat = false;
  p.entries.push({
    ...entry("task", "Existing"),
    stage: "Done",
    ideaIds: [row.id],
  });
  expect(dismissedIdeas(p)).toEqual([]);
});
