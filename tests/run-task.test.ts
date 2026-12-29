import { prepareRunCheck } from "../src/run-report";
import { test, expect } from "bun:test";
import { blank, addChat, type Entry } from "../src/state";
import type { TerminalTab } from "../src/terminal";
import {
  destination,
  emptyObservations,
  taskText,
  runFacts,
  saveRunTask,
} from "../src/run-task";

function fixture() {
  const p = blank();
  const chat = addChat(p, "lighting");
  chat.title = "sensitive chat title";
  chat.draft = "unpublished instructions";
  const run = {
    id: "run-id",
    root: "private-folder",
    name: "private action",
    cmd: "echo secrets",
    shortcut: "build",
    finished: 1250,
    exit: 2,
    report: {
      revision: "b".repeat(40),
      branch: "lighting",
      started: 1100,
      changed: 2,
      read: () => {
        throw Error("Logs must never be read");
      },
    },
    project: {
      p,
      id: "project",
      edit: (row: Entry) => {
        p.entries.push(row);
        return true;
      },
    },
  } as unknown as TerminalTab;
  const fields = { ...emptyObservations, title: "Check shadows" };
  const approval = () => ({
    scope: destination(run, chat)!,
    title: fields.title,
    body: taskText(fields, run),
  });
  return { p, chat, run, fields, approval };
}

test("task requires title and uses only explicitly provided content", () => {
  const { p, chat, run, fields, approval } = fixture();
  fields.title = " ";
  expect(saveRunTask(run, chat, fields, approval())).toBeUndefined();
  fields.title = "Check shadows";
  const row = saveRunTask(run, chat, fields, approval())!;
  expect(row.body).toBe("");
  expect(row.stage).toBe("To do");
  expect(row.attachments).toEqual([]);
  expect(row.thread).toBeUndefined();
  expect(row.branch).toBeUndefined();
  expect(p.messages.length).toBe(0);
  expect(JSON.stringify(row)).not.toMatch(
    /sensitive|secret|private|lighting|unpublished|run-id/,
  );
});
test("manual playtest observations and recorded status stay separate", () => {
  const { chat, run, fields, approval } = fixture();
  Object.assign(fields, {
    steps: "Open scene\n\nMove lamp",
    expected: "Soft",
    actual: "Harsh",
    result: true,
  });
  const first = approval();
  expect(first.body).toContain("1. Open scene\n2. Move lamp");
  expect(first.body).toContain("## Expected\n\nSoft");
  expect(first.body).toContain("## Observed\n\nHarsh");
  expect(first.body).toContain("Build failed (exit 2)");
  expect(first.body).not.toContain("lighting");
  fields.revision = true;
  expect(saveRunTask(run, chat, fields, first)).toBeUndefined();
  const next = approval();
  expect(next.body).toContain("lighting");
  expect(next.body).toContain("2 local changes");
  run.exit = 0;
  expect(saveRunTask(run, chat, fields, next)).toBeUndefined();
  expect(runFacts(run).result).toContain("Build passed");
  run.stopped = true;
  expect(runFacts(run).result).toContain("stopped");
  run.launchFailed = true;
  expect(runFacts(run).result).toContain("did not start");
  run.report!.changed = undefined;
  expect(runFacts(run).revision).toBe("");
});
test("private, closed, unfinished and redirected reports cannot become tasks", () => {
  const mutations: ((f: ReturnType<typeof fixture>) => void)[] = [
    ({ chat }) => Object.assign(chat, { privateChat: true }),
    ({ chat }) => (chat.closed = true),
    ({ chat, run }) => (run.report!.privateThread = chat.id),
    ({ run }) => (run.finished = undefined),
    ({ run }) => (run.root = "other"),
    ({ p }) => addChat(p, "lighting"),
    ({ p }) =>
      (p.config = {
        url: "https://team.invalid",
        projectId: "unapproved",
        key: "",
        nickname: "Test",
      }),
  ];
  for (const mutate of mutations) {
    const f = fixture();
    const approved = f.approval();
    mutate(f);
    expect(saveRunTask(f.run, f.chat, f.fields, approved)).toBeUndefined();
    expect(f.p.entries.length).toBe(0);
  }
});

test("check metadata discards stale state on error, cancellation or missing revision", async () => {
  const { run } = fixture();
  const revision = {
    stamp: "abc",
    branch: "(detached)",
    head: "a".repeat(40),
    dirty: 0,
  };
  const before = async () => ({ signature: "build", revision });
  expect(await prepareRunCheck(run.report, before, () => false)).toEqual(
    await before(),
  );
  expect(runFacts(run).revision).toBe("`detached` / aaaaaaaaaaaa / clean");
  await expect(
    prepareRunCheck(
      run.report,
      async () => {
        throw Error("shortcut changed");
      },
      () => false,
    ),
  ).rejects.toThrow("shortcut changed");
  expect(runFacts(run).revision).toBe("");
  expect(await prepareRunCheck(run.report, before, () => true)).toBeUndefined();
  expect(runFacts(run).revision).toBe("");
  expect(
    await prepareRunCheck(
      run.report,
      async () => ({ signature: "test" }),
      () => false,
    ),
  ).toEqual({ signature: "test" });
  expect(runFacts(run).revision).toBe("");
});
test("normalize pasted lists without removing version numbers", () => {
  const { fields, run } = fixture();
  fields.steps = "1. Open scene\n3) Move lamp\n* Test\n- Retry\n2.5 seconds";
  expect(taskText(fields, run)).toBe(
    "## Steps to reproduce\n\n1. Open scene\n2. Move lamp\n3. Test\n4. Retry\n5. 2.5 seconds",
  );
});
