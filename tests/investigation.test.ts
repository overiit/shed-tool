import { test, expect } from "bun:test";
import { entry } from "../src/state";
import { readProposals, researchRequest, inPool } from "../src/investigation";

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
    idea("candidate"),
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
});
test("agent can reference only attachments in this request, up to 12 ideas", () => {
  const data = { name: "concept.png", url: "blob:sample" };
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
  const { ideas } = readProposals(text, "thread", [], references, [data]);
  expect(ideas).toHaveLength(12);
  expect(ideas.every(inPool)).toBe(true);
  expect(ideas[0].attachments).toEqual([data, ...references]);
  expect(ideas[1].attachments).toEqual(references);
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
