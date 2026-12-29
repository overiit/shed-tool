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
