import { spyOn } from "bun:test";
import { Workspace } from "../src/session";
import { blank, entry } from "../src/state";
import { SyncClient, type SyncEvent } from "../sync/client";
import { test, expect } from "bun:test";
import {
  activityFor,
  beginActivity,
  markSeen,
  noteUpdate,
  summaryPrompt,
  unseen,
  type Activity,
} from "../src/catchup";

const config = {
  url: "https://studio.example",
  key: "example",
  nickname: "A",
  projectId: "abc",
};
function setup() {
  const p = { lastSeq: 0, config, activity: undefined as Activity | undefined };
  beginActivity(p);
  return p;
}
const sample = (seq: number) => ({
  seq,
  id: "e" + seq,
  created: Date.now(),
  kind: "entry",
  deviceId: "colleague",
  nickname: "Mia",
  branch: "main",
  payload: {
    title: "Door",
    type: "task",
    body: "Private detail",
    files: [{ name: "Private.png" }],
  },
});

test("initial replay, echo and ignored records are excluded", () => {
  const p = setup();
  noteUpdate(p.activity, sample(1), "local", "task");
  p.lastSeq = 1;
  markSeen(p);
  noteUpdate(p.activity, sample(2), "colleague", "task");
  noteUpdate(p.activity, sample(3), "local");
  expect(unseen(p)).toEqual([]);
  noteUpdate(p.activity, sample(4), "local", "task");
  expect(unseen(p)).toHaveLength(1);
  expect(summaryPrompt(p)).toContain("Door");
  expect(JSON.stringify(p.activity)).not.toContain("Private");
  expect(summaryPrompt(p)).not.toContain("Private");
});
test("disconnect, project change or same-id server change hides the previous feed", () => {
  const p = setup();
  markSeen(p);
  noteUpdate(p.activity, sample(1), "local", "task");
  expect(summaryPrompt({ ...p, config: undefined })).toBe("");
  for (const change of [
    { url: "https://other.example" },
    { projectId: "another" },
  ]) {
    const other = { ...p, config: { ...config, ...change } };
    expect(activityFor(other)).toBeUndefined();
    expect(unseen(other)).toHaveLength(0);
    expect(summaryPrompt(other)).toBe("");
    beginActivity(other);
    expect(other.activity?.rows).toEqual([]);
  }
  expect(unseen(p)).toHaveLength(1);
});
test("latest entry per ID retained up to 50 and seen cursor survives reconnect", () => {
  const p = setup();
  markSeen(p);
  for (let seq = 1; seq <= 70; seq++) {
    noteUpdate(p.activity, sample(seq), "local", "task" + seq);
    p.lastSeq = seq;
  }
  expect(unseen(p)).toHaveLength(50);
  expect(p.activity?.truncated).toBe(true);
  markSeen(p);
  const resumed = structuredClone(p);
  beginActivity(resumed);
  expect(unseen(resumed)).toHaveLength(0);
  noteUpdate(resumed.activity, sample(71), "local", "task70");
  noteUpdate(resumed.activity, sample(72), "local", "task70");
  expect(unseen(resumed).map((row) => row.seq)).toEqual([72]);
  expect(resumed.activity?.truncated).toBe(false);
});
test("inventory updates ignore order and repeated heartbeat", () => {
  const p = setup();
  markSeen(p);
  const before = [
    { branch: "main", title: "Master" },
    { branch: "dev", title: "Play" },
  ];
  const event = {
    ...sample(1),
    kind: "workspaces",
    payload: [...before].reverse(),
  };
  noteUpdate(p.activity, event, "local", undefined, before);
  expect(unseen(p)).toHaveLength(0);
  noteUpdate(
    p.activity,
    { ...event, payload: [{ branch: "main", title: "Main" }] },
    "local",
    undefined,
    before,
  );
  expect(unseen(p).map((row) => row.status)).toEqual([
    "No longer listed by Mia",
    "Renamed",
  ]);
});

test("removing one listing does not disable a workspace shared by another teammate", () => {
  const p = setup();
  markSeen(p);
  const event = { ...sample(1), kind: "workspaces", payload: [] };
  const before = [{ branch: "main", title: "Master" }];
  noteUpdate(p.activity, event, "local", undefined, before, [
    { branch: "main", title: "Menu" },
  ]);
  expect(unseen(p)[0]).toMatchObject({ title: "Menu", unavailable: false });
});

function projectFixture() {
  const p = blank();
  const ws = new Workspace(
    "fixture",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  p.config = { ...config, deviceId: "device" };
  p.cursorProject = config.projectId;
  p.lastSeq = 25;
  beginActivity(p);
  const client = (ws.client = new SyncClient(p.config));
  const remote = (seq: number, id: string) => ({
    ...sample(seq),
    payload: {
      ...sample(seq).payload,
      files: [],
      id,
      updated: Date.now(),
      revision: "their-change",
    },
  });
  return { p, ws, client, remote };
}
test("a new host starts from zero even when its first packet arrives early", async () => {
  const { p, ws, remote } = projectFixture();
  p.entries.push({
    ...entry("task", "My work"),
    id: "mine",
    sharedProject: "abc",
    awaitingEcho: true,
    pendingEvent: "queued",
  });
  let batch: Promise<void> | void = undefined;
  const start = spyOn(SyncClient.prototype, "start").mockImplementation(
    async function (this: SyncClient) {
      batch = this["hooks"].onEvents?.([remote(1, "first")]);
      return {
        project: { id: "abc", name: "Team", repo: "" },
        storage: "local",
        owner: false,
      };
    },
  );
  try {
    await ws.connect({ ...p.config!, url: "https://other.example" });
    await batch;
    expect(start).toHaveBeenCalledWith(0, undefined, false, undefined);
    expect(p.lastSeq).toBe(1);
    expect(p.entries.find((row) => row.id === "first")?.title).toBe("Door");
    expect(p.entries[0]).toMatchObject({
      title: "My work",
      localOnly: true,
      awaitingEcho: false,
    });
    expect(unseen(p)).toEqual([]);
    const disk = structuredClone(p);
    beginActivity(disk);
    expect(activityFor(disk)?.ready).toBe(false);
    ws.client!["hooks"].onCaughtUp!();
    expect(p.activity?.seen).toBe(1);
    await ws["receive"](ws.client!, [remote(2, "next")]);
    expect(unseen(p).map((row) => row.id)).toEqual(["next"]);
  } finally {
    start.mockRestore();
    ws.stopSync();
  }
});
test("a deferred remote task becomes reviewable after reconciliation", async () => {
  const { p, ws, client, remote } = projectFixture();
  p.entries.push({
    ...entry("task", "My change"),
    id: "issue",
    revision: "local",
    sharedProject: config.projectId,
    localOnly: true,
  });
  await ws["receive"](client, [remote(26, "issue")]);
  expect(p.deferredEntries?.["id:issue"]).toBeDefined();
  ws["reconcile"](client);
  expect(p.entries[0].title).toBe("Door");
  expect(p.entries[1].title).toContain("My change");
  expect(unseen(p).map((row) => row.id)).toEqual(["issue"]);
});
test("a broken preview cannot hold back valid sync events", async () => {
  const { p, ws, client, remote } = projectFixture();
  const lookup = spyOn(p.activity!.rows, "findIndex").mockImplementationOnce(
    () => {
      throw Error("broken preview");
    },
  );
  try {
    await ws["receive"](client, [remote(26, "first"), remote(27, "second")]);
    expect(p.lastSeq).toBe(27);
    expect(p.entries).toHaveLength(2);
    expect(unseen(p).map((row) => row.id)).toEqual(["second"]);
  } finally {
    lookup.mockRestore();
  }
});
test("runner results are announced by the originating device and excluded", async () => {
  const { p, ws, client } = projectFixture();
  const packets: SyncEvent[] = [];
  client["queue"] = {
    enqueue: async ({ body }: { body: string }) =>
      packets.push({ ...JSON.parse(body), seq: 26, created: Date.now() }),
  } as unknown as NonNullable<SyncClient["queue"]>;
  await client.publish(
    "message",
    {
      id: "job",
      author: "Workshop runner",
      title: "Demo",
      role: "assistant",
      state: "done",
      text: "Done",
      events: [],
      files: [],
    },
    { thread: "runner", branch: "main" },
  );
  await ws["receive"](client, packets);
  expect(p.messages[0]?.author).toBe("Workshop runner");
  expect(unseen(p)).toEqual([]);
});
