import { test, expect } from "bun:test";
import { candidate, imported } from "../src/local-work";
import { entry } from "../src/state";

test("team copies retain files without local profile data", async () => {
  const task = entry(
    "task",
    "Keep counter visible",
    "Review res://counter.gd and https://example.test/guide",
  );
  task.stage = "Review";
  task.branch = "personal";
  task.creator = "Local owner";
  task.revision = "private";
  const file = new File(["Artist review"], "counter.txt");
  task.attachments.push({
    name: file.name,
    file,
    url: "blob:test",
    source: "local/path",
  });
  const row = await candidate(task, []);
  expect(row?.stage).toBe("Review");
  expect(row?.id).toBe(task.id);
  expect(await row?.attachments[0].file?.text()).toBe("Artist review");
  expect(JSON.stringify(row)).not.toMatch(
    /personal|Local owner|private|local\/path|blob:test/,
  );
  expect(task.attachments[0].url).toBe("blob:test");
  expect(imported({ entries: [{ ...task, deleted: true }] }, task.id)).toBe(
    true,
  );
  expect(
    imported(
      { entries: [], entryHeads: { ["id:" + task.id]: "revision" } },
      task.id,
    ),
  ).toBe(true);
  expect(imported({ entries: [] }, task.id)).toBe(false);
});
test("commands, linked work, secrets and partial transfers are excluded", async () => {
  const doc = entry("doc", "Lighting notes", "Counter rule");
  const file = {
    name: "sample.txt",
    url: "",
    file: new File(["Notes"], "sample.txt"),
  };
  for (const row of [
    entry("action", "Run"),
    entry("setting", "Options"),
    entry("handoff", "Chat"),
    { ...doc, deleted: true },
    { ...doc, sharedProject: "past" },
    { ...doc, thread: "private" },
    { ...doc, stage: "Suggestion" },
    { ...doc, body: "DB_PASS=sample" },
    { ...doc, body: "https://name:sample@example.test/" },
    { ...doc, body: "SHED_ACTION: run" },
    { ...doc, body: ["C:", "Users", "Example", "note.txt"].join("\\") },
    { ...doc, attachments: [file, { ...file, name: "thread.md" }] },
    { ...doc, attachments: [{ ...file, privateChat: true }] },
    { ...doc, attachments: [{ ...file, name: ".env.local" }] },
    {
      ...doc,
      attachments: [
        { ...file, file: new File(["api_key=example"], "sample.txt") },
      ],
    },
    {
      ...doc,
      attachments: [
        { name: "other.txt", url: "https://example.test", source: "file.txt" },
      ],
    },
    { ...doc, attachments: Array(129).fill(file) },
  ]) {
    expect(await candidate(row, [])).toBeUndefined();
  }
});

test("ordinary project terms and docs links remain eligible", async () => {
  const doc = entry(
    "doc",
    "Task-management and risk-assessment",
    "Design token: blue. Visit https://example.test/users/1",
  );
  expect((await candidate(doc, []))?.title).toBe(doc.title);
});
test("files checked through the end, across boundaries and in both UTF-16 byte orders", async () => {
  const doc = entry("doc", "Local notes");
  for (const name of ["key.p12", "PRIVATE.JKS", "private.keystore"]) {
    expect(
      await candidate(
        {
          ...doc,
          attachments: [{ name, url: "", file: new File(["test"], name) }],
        },
        [],
      ),
    ).toBeUndefined();
  }
  const text = Buffer.from("api_key=sample", "utf16le");
  for (const data of [
    text,
    Buffer.from(text).swap16(),
    new Blob([new Uint8Array(2 * 1024 * 1024 - 3), "db_pass=example"]),
    new Blob(["\0", new Uint8Array(2 * 1024 * 1024), "secret: sample"]),
  ]) {
    const file = new File([data], "data.bin");
    expect(
      await candidate(
        { ...doc, attachments: [{ name: file.name, file, url: "" }] },
        [],
      ),
    ).toBeUndefined();
  }
});
