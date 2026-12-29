import { rememberText, clearText, inReviewScope } from "../src/edit-review";
import { Workspace } from "../src/session";
import { connectProject } from "../src/reconnect";
import { totals, cost } from "../src/usage";
import { MessageStream } from "../sync/stream";
import { test, expect } from "bun:test";
import { slug } from "../src/native";
import { searchPath, searchText, visibleFile, defaults } from "../src/search";
import { chatFor, entry, blank, addChat, reopenChat } from "../src/state";
import { readFields } from "../src/suggestions";
import { responseText } from "../src/response";
import { actionStatus } from "../src/RunnerProgress";
import type { Message } from "../src/state";

test("a directory account cannot move a saved profile or its pending work across server or project boundaries", async () => {
  const ws = new Workspace(
    "kitchen",
    blank(),
    () => {},
    () => {},
  );
  const first = {
    url: "https://studio.example/team",
    projectId: "abc",
    key: "saved",
    nickname: "Sam",
    deviceId: "device",
    queueId: "pending",
  };
  ws.p.config = first;
  for (const other of [
    { url: "https://studio.example/other" },
    { projectId: "another" },
  ]) {
    await expect(
      connectProject(ws, { ...first, ...other, key: "new" }, "open", "Kitchen"),
    ).rejects.toThrow("original server and project");
    expect(ws.p.config).toBe(first);
  }
  ws.p.config = undefined;
  await expect(connectProject(ws, first, "open", "Kitchen")).rejects.toThrow(
    "original server and project",
  );
  ws.jobs.set("main", {} as never);
  await expect(connectProject(ws, first, "link", "Kitchen")).rejects.toThrow(
    "local work stays private",
  );
  ws.p.config = first;
  await expect(ws.connect({ ...first, key: "new" }, true)).rejects.toThrow(
    "Finish active jobs",
  );
});
test("opening a project under the same key preserves its nickname, presence settings and queue", async () => {
  const ws = new Workspace(
    "kitchen",
    blank(),
    () => {},
    () => {},
  );
  const prior = {
    url: "https://studio.example/team",
    projectId: "abc",
    key: "saved",
    nickname: "Sam",
    deviceId: "device",
    queueId: "pending",
    shareCursor: true,
  };
  ws.p.config = prior;
  const connected: Array<typeof ws.p.config> = [];
  ws.connect = async (next) => {
    connected.push(next);
  };
  await connectProject(
    ws,
    {
      ...prior,
      nickname: "Another name",
      deviceId: "other",
      shareCursor: false,
    },
    "open",
    "Kitchen",
  );
  expect(connected[0]).toBe(prior);
  prior.projectId = crypto.randomUUID();
  prior.url += "/p/" + prior.projectId;
  await connectProject(
    ws,
    { ...prior, url: "https://studio.example/team" },
    "open",
    "Kitchen",
  );
  expect(connected[1]).toBe(prior);
  await expect(
    connectProject(
      ws,
      { ...prior, url: "https://studio.example/team/p/" + crypto.randomUUID() },
      "open",
      "Kitchen",
    ),
  ).rejects.toThrow("original server and project");
});
test("runner phases distinguish stale device, disconnected server and cancellation without publishing private job metadata", async () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  const data: string[] = [];
  ws.client = {
    config: { projectId: "abc" },
    publish: async (_kind: string, entry: unknown) => {
      data.push(JSON.stringify(entry));
      return "event";
    },
  } as unknown as NonNullable<Workspace["client"]>;
  const now = 100000;
  const job: NonNullable<Message["remoteAction"]> = {
    name: "Export",
    device: "Kitchen",
    platform: "win32",
    stage: "uploading",
    checked: now,
    beat: now,
    percent: 45,
    zip: true,
  };
  const m: Message = {
    id: "test",
    thread: "design",
    branch: "main",
    role: "assistant",
    author: "Kitchen",
    text: "",
    at: now,
    events: [],
    attachments: [],
    state: "working",
    remoteAction: job,
  };
  expect(actionStatus(m, now)).toBe("Uploading build (45%)");
  job.beat = now - 12000;
  expect(actionStatus(m, now)).toBe("Waiting for runner");
  expect(actionStatus(m, now + 12000)).toBe("Waiting for server");
  job.contact = "stopping";
  expect(actionStatus(m, now)).toBe("Requesting cancellation");
  job.contact = "unknown";
  expect(actionStatus(m, now)).toBe("Outcome unknown");
  delete job.contact;
  job.artifact = {
    url: "https://studio.example",
    project: "abc",
    keyId: "owner",
  };
  m.state = "done";
  expect(actionStatus(m, now)).toBe("Build ready");
  ws["publish"](m);
  await ws["pending"];
  expect(data.length).toBe(1);
  expect(data[0]).not.toContain("studio.example");
  expect(data[0]).not.toContain("remoteAction");
});

test("workspace names avoid branch and namespace collisions", () => {
  expect(
    slug("Kitchen / Lighting!", ["Kitchen-lighting", "kitchen-lighting-2"]),
  ).toBe("kitchen-lighting-3");
  expect(slug("Kitchen", ["kitchen/test"])).toBe("kitchen-2");
  expect(slug(" ? ", [])).toBe("workspace");
});
test("closed tabs free up numbers and keep history on reopen", () => {
  const project = blank();
  const first = addChat(project, "main");
  const second = addChat(project, "main");
  second.draft = "Previous draft";
  expect(addChat(project, "main").title).toBe("New chat 3");
  second.closed = true;
  expect(addChat(project, "main").title).toBe("New chat 2");
  expect(addChat(project, "feature").title).toBe("New chat");
  reopenChat(project, second);
  expect(second.title).toBe("New chat 4");
  expect(second.draft).toBe("Previous draft");
  first.closed = true;
  expect(addChat(project, "main").title).toBe("New chat");
});
test("search respects extension order and hidden paths", () => {
  expect(searchText("src/card-asd.gd", "card.gd")).toBe(true);
  expect(searchText("card.gd.uid", "card.gd")).toBe(true);
  expect(searchPath("art/card-asd.gd", "card.gd ext:gd -path:legacy")).toBe(
    true,
  );
  expect(searchPath("legacy/card.gd", "card.gd -path:legacy")).toBe(false);
  expect(
    searchText("table service", 'stage:"in progress" -dinner', {
      stage: "In progress",
    }),
  ).toBe(true);
  expect(searchText("guagd-card", "card.gd")).toBe(false);
  expect(
    visibleFile("card.gd.uid", {
      ...defaults,
      rules: [{ pattern: "\\.uid$", enabled: true }],
    }),
  ).toBe(false);
});
test("switching tabs and branches keeps drafts separate", () => {
  const p = blank();
  const chat = chatFor(p, "main");
  chat.draft = "Adjust shadows";
  const second = addChat(p, "main");
  expect(chatFor(p, "main")).toBe(second);
  expect(chatFor(p, "test").draft).toBe("");
  second.closed = true;
  expect(chatFor(p, "main").draft).toBe("Adjust shadows");
});
test("render validated controls only, preserve invalid responses for review", () => {
  const fields = JSON.stringify([
    { label: "Exposure", min: 0, max: 2, value: 1 },
  ]);
  expect(readFields(fields)).toHaveLength(1);
  expect(responseText("Test\nSHED_CONTROLS: " + fields)).toBe("Test");
  expect(
    readFields('[{"label":"Run","options":"bad","value":"bad"}]'),
  ).toHaveLength(0);
  expect(responseText("SHED_CONTROLS: invalid")).toBe("SHED_CONTROLS: invalid");
});

test("streamed and final activity omit private media paths", () => {
  const stream = new MessageStream();
  const path = ["C:", "Users", "private", "file.png"].join("/");
  const item = {
    role: "assistant",
    state: "working",
    text: "",
    events: [
      {
        id: "1",
        type: "media",
        path,
        text: "Read " + path,
      },
    ],
  };
  for (const state of ["working", "done"]) {
    item.state = state;
    const event = stream.capture(item).payload.events[0];
    expect(event.text).toBe("Read ~/file.png");
    expect(event).not.toHaveProperty("path");
  }
});

test("provider cache fields do not double count input", () => {
  const rates = { input: "2", cached: "0.5", output: "10" };
  const report = {
    input_tokens: 1000000,
    cached_input_tokens: 500000,
    output_tokens: 100000,
  };
  expect(cost(report, rates).estimated).toBe(2.25);
  expect(cost({ ...report, total_cost_usd: 0.23 }, rates)).toEqual({
    reported: 0.23,
    estimated: 0,
    missing: 0,
  });
  expect(cost(report).missing).toBe(1);
  expect(
    totals([
      { input_tokens: 100, cached_input_tokens: 70, output_tokens: 8 },
      {
        input_tokens: 10,
        cache_creation_input_tokens: 4,
        cache_read_input_tokens: 55,
        output_tokens: 12,
      },
    ]),
  ).toEqual({ input: 169, cached: 125, output: 20 });
});

test("home directory redaction keeps adjacent commands", () => {
  const stream = new MessageStream();
  const home = ["C:", "Users", "test"].join("\\");
  const text =
    "cd " +
    home +
    " && ls /home/bob && cat src/x && cd " +
    home.replaceAll("\\", "\\\\") +
    "\\\\src";
  const result = stream.capture({
    role: "assistant",
    text: "",
    events: [{ id: "1", type: "tool", text }],
  });
  expect(result.payload.events[0].text).toBe(
    "cd ~ && ls ~ && cat src/x && cd ~/src",
  );
});

test("redaction preserves repository paths and hides spaced home names", () => {
  const home = ["C:", "Users", "Example Person", "src"].join("\\");
  const relative = "src/home/index.tsx app/users/list/page.tsx";
  const text = relative + " Read " + home;
  const result = new MessageStream().capture({
    role: "assistant",
    text: "",
    events: [{ id: "1", type: "tool", text }],
  });
  expect(result.payload.events[0].text).toBe(relative + " Read ~/src");
});

test("home redaction handles WSL, Git Bash and separate command arguments", () => {
  const text = "cp /home/bob src/x && cp /c/Users/Jane/x /mnt/c/Users/Jane/y";
  const result = new MessageStream().capture({
    role: "assistant",
    text: "",
    events: [{ id: "1", type: "tool", text }],
  });
  expect(result.payload.events[0].text).toBe("cp ~ src/x && cp ~/x ~/y");
});

test("a delayed steering confirmation cannot stop a dispatched request", async () => {
  const p = blank();
  const c = addChat(p, "main");
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  const item = {
    ...c,
    id: "queued",
    root: "root",
    draft: "test",
    member: "before",
  };
  c.queue = [];
  let sent = 0;
  ws.send = async () => {
    sent++;
  };
  await ws.runQueued("root", c, item, true);
  expect(sent).toBe(0);
  c.queue = [item];
  await ws.runQueued("root", c, item);
  expect(sent).toBe(1);
  item.draft = "review";
  const remote = { ...item, target: "previous-runner" };
  c.queue = [remote];
  await expect(ws.runQueued("root", c, remote)).rejects.toThrow(
    "workspace, server or device changed",
  );
  expect(sent).toBe(1);
});

test("rejected handoff retries and edits stay local until shared", async () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  let sequence = 0;
  ws.client = {
    profile: { nickname: "Jules" },
    config: { projectId: "team" },
    publish: async () => String(++sequence),
  } as unknown as NonNullable<Workspace["client"]>;
  for (const type of [
    "handoff",
    "task",
    "doc",
    "license",
    "action",
    "setting",
  ] as const) {
    ws.edit({
      type,
      id: type,
      title: type,
      body: "original",
      updated: 0,
      attachments: [],
    });
    await ws["pending"];
    const row = p.entries.find((r) => r.id === type)!;
    const first = String(sequence);
    ws["rejectEntry"](first);
    expect(row.localOnly).toBe(true);
    ws.edit({ ...row, body: "retry" });
    await ws["pending"];
    ws["rejectEntry"](first);
    expect(row.awaitingEcho).toBe(true);
    expect(row.pendingEvent).toBe(String(sequence));
    ws["rejectEntry"](String(sequence));
    expect(row.localOnly).toBe(true);
    expect(row.awaitingEcho).toBe(false);
    expect(row.pendingEvent).toBeUndefined();
    expect(row.body).toBe("retry");
    if (type !== "handoff") {
      p.config = ws.client.config;
      expect(ws.localEntries()).toContain(row);
    }
  }
});

test("failed connection leaves edits available to share", async () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  const config = { projectId: "team" } as NonNullable<typeof p.config>;
  p.config = config;
  ws["opening"] = {
    config,
    start: async () => {
      throw Error("Unauthorized");
    },
  } as unknown as NonNullable<Workspace["client"]>;
  ws.edit({
    id: "task",
    type: "task",
    title: "Test",
    body: "draft",
    updated: 0,
    attachments: [],
  });
  await ws["pending"];
  expect(ws.localEntries()[0]?.body).toBe("draft");
  expect(p.entries[0].awaitingEcho).toBe(false);
});

for (const rejected of [true, false]) {
  test(
    "peer edit before " +
      (rejected ? "rejection" : "acknowledgment") +
      " preserves both versions",
    async () => {
      const p = blank();
      const ws = new Workspace(
        "root",
        p,
        () => {},
        () => {},
      );
      ws.save = () => {};
      const client = (ws.client = {
        config: { projectId: "team" },
        profile: { deviceId: "me" },
        publish: async () => "outgoing",
      } as unknown as NonNullable<Workspace["client"]>);
      const task = {
        id: "task",
        type: "task" as const,
        title: "Test",
        body: "base text",
        sharedProject: "team",
        updated: 0,
        attachments: [],
        revision: "base",
      };
      p.entries.push({ ...task });
      p.entryHeads = { "id:task": "base" };
      ws.edit({ ...task, body: "draft" });
      await ws["pending"];
      const payload = { ...p.entries[0], files: [] };
      const receive = (mine: boolean) =>
        ws["applyEvent"](client, {
          kind: "entry",
          deviceId: mine ? "me" : "peer",
          seq: mine ? 2 : 1,
          payload: mine
            ? payload
            : { ...payload, body: "remote", revision: "theirs" },
        } as unknown as Parameters<Workspace["applyEvent"]>[1]);
      receive(false);
      ws["reconcile"](client);
      expect(p.entries[0].body).toBe("draft");
      if (rejected) ws["rejectEntry"]("outgoing");
      else receive(true);
      ws["reconcile"](client);
      expect(p.entries.map((e) => e.body)).toEqual(["remote", "draft"]);
      expect(p.entries[1].localOnly).toBe(rejected);
      expect(p.entries[1].reviewFields).toEqual(["body"]);
      expect(p.entries.some((e) => e.awaitingEcho)).toBe(false);
    },
  );
}

test("changing keys releases queued handoffs and edits for retry", () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  p.config = {
    projectId: "team",
    key: "old",
    url: "https://example.org",
    nickname: "abc",
  };
  for (const type of ["handoff", "task"] as const)
    p.entries.push({
      type,
      id: type,
      title: type,
      body: "draft",
      updated: 0,
      attachments: [],
      sharedProject: "team",
      awaitingEcho: true,
      pendingEvent: type,
    });
  ws["recoverQueue"]({ ...p.config });
  expect(p.entries.every((e) => e.awaitingEcho)).toBe(true);
  ws["recoverQueue"]({ ...p.config, key: "new" });
  expect(
    p.entries.every((e) => e.localOnly && !e.pendingEvent && !e.awaitingEcho),
  ).toBe(true);
});

test("rejection followed by an accepted edit restores the original and keeps the conflict", async () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  let seq = 0;
  const client = (ws.client = {
    config: { projectId: "team" },
    profile: { deviceId: "me" },
    publish: async () => String(++seq),
  } as unknown as NonNullable<Workspace["client"]>);
  const task = {
    id: "task",
    type: "task" as const,
    title: "Test",
    body: "original",
    updated: 0,
    attachments: [],
    revision: "base",
  };
  p.entries.push({ ...task });
  p.entryHeads = { "id:task": "base" };
  p.config = { ...client.config, key: "old" };
  for (const body of ["first draft", "edited draft"]) {
    ws.edit({ ...p.entries[0], body });
    await ws["pending"];
  }
  ws["recoverQueue"]({ ...p.config, key: "new" });
  expect(p.entries[0].baseRevision).toBe("base");
  ws["reconcile"](client);
  expect(p.entries.length).toBe(1);
  expect(p.entries[0].baseRevision).toBe("base");
  expect(p.entries[0].body).toBe("edited draft");
  ws.edit({ ...p.entries[0], deleted: true });
  await ws["pending"];
  ws["rejectEntry"](String(seq));
  expect(ws.localEntries()[0]?.deleted).toBe(true);
  expect(ws.shareLocal(["task"])).toBe(1);
  await ws["pending"];
  expect(p.entries[0].baseRevision).toBe("base");
  ws["rejectEntry"](String(seq));
  for (const body of ["first", "second"]) {
    ws.edit({ ...p.entries[0], deleted: false, body });
    await ws["pending"];
  }
  ws["rejectEntry"](String(seq - 1));
  ws["applyEvent"](client, {
    kind: "entry",
    deviceId: "me",
    seq: 2,
    payload: { ...p.entries[0], files: [] },
  } as unknown as Parameters<Workspace["applyEvent"]>[1]);
  ws["reconcile"](client);
  expect(p.entries.map((e) => e.body)).toEqual(["original", "second"]);
  expect(p.entries[1].reviewSource).toBe("task");
  expect(p.entries.some((e) => e.awaitingEcho)).toBe(false);
  const deletion = {
    ...p.entries[0],
    files: [],
    deleted: true,
    baseRevision: "base",
  };
  for (const revision of ["delete1", "delete2"]) {
    ws["applyEvent"](client, {
      kind: "entry",
      deviceId: "peer",
      seq: revision === "delete1" ? 3 : 4,
      payload: { ...deletion, revision },
    } as unknown as Parameters<Workspace["applyEvent"]>[1]);
  }
  expect(p.entries).toHaveLength(2);
  expect(p.entries[0].deleted).toBe(true);
});

test("disconnected actions and settings are opt-in after reconnecting", async () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  const config = {
    projectId: "team",
    key: "key",
    url: "https://example.org",
    nickname: "abc",
  };
  const client = {
    config,
    publish: async () => "retry",
  } as unknown as NonNullable<Workspace["client"]>;
  ws["opening"] = client;
  ws.edit({
    type: "action",
    id: "play",
    title: "Play",
    body: "play",
    updated: 0,
    attachments: [],
  });
  p.entries.push({
    type: "setting",
    id: "prefs",
    title: "Files",
    body: "old",
    updated: 0,
    attachments: [],
    sharedProject: "team",
  });
  ws.edit({
    type: "setting",
    id: "prefs",
    title: "Files",
    body: "new",
    updated: 0,
    attachments: [],
  });
  expect(p.entries.every((e) => e.localOnly && !e.awaitingEcho)).toBe(true);
  expect(p.entries[1].sharedProject).toBe("team");
  ws["opening"] = undefined;
  ws.client = client;
  p.config = config;
  expect(ws.localEntries().map((e) => e.id)).toEqual(["play", "prefs"]);
  expect(ws.shareLocal(["play"])).toBe(1);
  await ws["pending"];
  expect(p.entries[0].pendingEvent).toBe("retry");
  expect(p.entries[1].localOnly).toBe(true);
});

test("discovered actions stay local through edits until shared", async () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  let sent = 0;
  ws.client = {
    profile: { nickname: "Sam" },
    config: { projectId: "team" },
    publish: async () => String(++sent),
  } as unknown as NonNullable<Workspace["client"]>;
  ws.edit({
    id: "cmd",
    type: "action",
    title: "Test",
    body: "bun run test",
    privateAction: true,
    localOnly: true,
    attachments: [],
    updated: 1,
  });
  ws.edit({ ...p.entries[0], title: "Test project" });
  await ws["pending"];
  expect(sent).toBe(0);
  ws.shareLocal(["cmd"]);
  await ws["pending"];
  expect(sent).toBe(1);
  expect(p.entries[0].privateAction).toBeUndefined();
});

test("promoted suggestions keep local drafts private until shared with the same team", async () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  const uploads: unknown[] = [];
  const client = (ws.client = {
    config: { projectId: "team" },
    profile: { deviceId: "me" },
    publish: async (_: string, payload: unknown) => {
      uploads.push(payload);
      return "event";
    },
  } as unknown as NonNullable<Workspace["client"]>);
  p.config = client.config;
  const task = {
    id: "idea",
    type: "task" as const,
    stage: "Suggested",
    investigation: "chat",
    title: "Check lighting",
    body: "My private text",
    localOnly: true,
    revision: "offline",
    sharedProject: "team",
    updated: 0,
    attachments: [],
  };
  p.entries.push(task);
  ws["applyEvent"](client, {
    kind: "entry",
    deviceId: "peer",
    seq: 2,
    payload: {
      ...task,
      body: "Shared version",
      stage: "To do",
      revision: "published",
      files: [],
    },
  } as unknown as Parameters<Workspace["applyEvent"]>[1]);
  const copy = p.entries[1];
  expect(copy.localOnly).toBe(true);
  expect(copy.sharedProject).toBeUndefined();
  ws.edit({ ...copy, stage: "Done" });
  await ws["pending"];
  expect(uploads.length).toBe(0);
  p.config = { ...client.config, projectId: "other" };
  expect(ws.shareLocal([copy.id])).toBe(0);
  p.config = client.config;
  expect(ws.shareLocal([copy.id])).toBe(1);
  await ws["pending"];
  expect(uploads.length).toBe(1);
  expect(JSON.stringify(uploads)).not.toContain("reviewSource");
  ws["applyEvent"](client, {
    kind: "entry",
    deviceId: "me",
    seq: 3,
    payload: uploads[0],
  } as unknown as Parameters<Workspace["applyEvent"]>[1]);
  expect(copy.localOnly).toBe(false);
  expect(copy.awaitingEcho).toBe(false);
  ws.client = undefined;
  ws.edit({ ...copy, body: "Edited while offline" });
  ws.edit({ ...copy, deleted: true });
  expect(copy.sharedProject).toBe("team");
  expect(copy.localOnly).toBe(true);
  ws.client = client;
  expect(ws.shareLocal([copy.id])).toBe(1);
  await ws["pending"];
  expect(uploads[1]).toMatchObject({ id: copy.id, deleted: true });
});

test("comparison history keeps shared revisions through offline edits and bounds total retained text", () => {
  const p = blank();
  const task = {
    id: "task",
    type: "doc" as const,
    title: "Notes",
    body: "x".repeat(100000),
    revision: "shared",
    sharedProject: "team",
    updated: 0,
    attachments: [],
  };
  rememberText(p, task);
  for (let i = 0; i < 10; i++)
    rememberText(p, { ...task, localOnly: true, revision: String(i) });
  expect(
    Object.values(p.reviewBases ?? {})
      .flat()
      .map((r) => r.revision),
  ).toEqual(["shared"]);
  for (let i = 0; i < 20; i++) rememberText(p, { ...task, id: String(i) });
  expect(Object.keys(p.reviewBases ?? {})).toHaveLength(9);
  clearText(p, "team");
  expect(p.reviewBases).toEqual({});
});

test("repeated offline edits preserve the shared comparison base after a teammate edits the document", () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  const client = {
    config: { projectId: "team" },
    profile: { deviceId: "me" },
  } as unknown as NonNullable<Workspace["client"]>;
  p.config = client.config;
  const task = {
    id: "doc",
    type: "doc" as const,
    title: "Notes",
    body: "Shared",
    updated: 0,
    revision: "base",
    sharedProject: "team",
    attachments: [],
  };
  p.entries.push({ ...task });
  p.entryHeads = { "id:doc": "base" };
  for (let i = 0; i < 8; i++) ws.edit({ ...p.entries[0], body: "Draft " + i });
  ws.client = client;
  ws["applyEvent"](client, {
    kind: "entry",
    deviceId: "peer",
    seq: 2,
    payload: {
      ...task,
      title: "Team notes",
      revision: "peer",
      baseRevision: "base",
      files: [],
    },
  } as unknown as Parameters<Workspace["applyEvent"]>[1]);
  ws["reconcile"](client);
  expect(p.entries[1]).toMatchObject({
    body: "Draft 7",
    reviewFields: ["body"],
    reviewSource: "doc",
    localOnly: true,
  });
});

test("private task copies stay out of edit history and cannot reshare previous attachments", () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  const chat = addChat(p, "main");
  chat.privateChat = true;
  const task = {
    ...entry("task", "Keep this local"),
    thread: chat.id,
    revision: "old",
    sharedProject: "team",
  };
  p.config = { projectId: "team" } as NonNullable<typeof p.config>;
  p.entries.push(task);
  rememberText(p, task);
  expect(inReviewScope(task, p)).toBe(false);
  expect(p.reviewBases).toBeUndefined();
  chat.privateChat = false;
  task.attachments.push({ name: "draft", url: "", privateChat: true });
  rememberText(p, task);
  expect(p.reviewBases).toBeUndefined();
  expect(inReviewScope(task, p)).toBe(false);
  expect(ws.edit({ ...task, attachments: [] })).toBe(false);
});
