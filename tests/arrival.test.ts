import { test, expect } from "bun:test";
import { blank, entry, type Entry } from "../src/state";
import { arrivalItems } from "../src/TeamArrival";

test("the welcome screen only links ready items in this project", () => {
  const p = blank();
  const task = {
    ...entry("task", "Counter"),
    sharedProject: "kitchen",
    updated: 12,
  };
  const doc = {
    ...entry("doc", "Start"),
    sharedProject: "kitchen",
    updated: 13,
  };
  const revision = {
    ...entry("handoff", "Lighting", "a".repeat(40)),
    branch: "lamps",
    sharedProject: "kitchen",
    updated: 14,
  };
  const exclude = (props: Partial<Entry>) => ({
    ...task,
    id: crypto.randomUUID(),
    updated: 90,
    ...props,
  });
  p.entries = [
    task,
    doc,
    revision,
    exclude({ stage: "Suggested" }),
    exclude({ stage: "Dismissed" }),
    exclude({ stage: "Done" }),
    exclude({ sharedProject: "elsewhere" }),
    exclude({ localOnly: true }),
    exclude({ pendingEvent: "pending" }),
    exclude({ deleted: true }),
    exclude({ needsReview: true }),
    exclude({ id: "pending" }),
    exclude({ updated: Number.MAX_SAFE_INTEGER }),
    exclude({ type: "handoff", body: "0".repeat(40), branch: "test" }),
    exclude({ type: "handoff", body: "a".repeat(40) }),
    exclude({ type: "setting" }),
  ];
  expect(arrivalItems(p)).toEqual([]);
  p.config = {
    url: "https://studio.example.com",
    key: "fixture",
    nickname: "Robin",
    projectId: "kitchen",
  };
  p.deferredEntries = {
    "id:pending": {} as NonNullable<typeof p.deferredEntries>[string],
  };
  expect(arrivalItems(p)).toEqual([revision, task, doc]);
  p.entries.reverse();
  expect(arrivalItems(p)).toEqual([revision, task, doc]);
});
