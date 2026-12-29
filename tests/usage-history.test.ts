import { test, expect } from "bun:test";
import {
  conversations,
  chatLookup,
  reports,
  savedReports,
  deduplicate,
  buckets,
  localDate,
  previousDay,
} from "../src/usage-history";
import { cost, totals } from "../src/usage";
import type { Message } from "../src/state";
const row: Message = {
  id: "main",
  author: "Codex",
  role: "assistant",
  branch: "main",
  thread: "meal",
  at: +localDate("2025-03-08"),
  text: "private",
  attachments: [],
  events: [
    {
      type: "usage",
      id: "main",
      text: "Usage",
      usage: {
        model: "model-a",
        input_tokens: 30,
        cached_input_tokens: 10,
        output_tokens: 2,
        private: "secret",
      },
    },
    {
      type: "usage",
      id: "main",
      text: "Claude Code usage",
      usage: {
        model: "sonnet",
        input_tokens: 9,
        cache_read_input_tokens: 8,
        cache_creation_input_tokens: 6,
        output_tokens: 7,
        total_cost_usd: 0,
      },
    },
  ],
};
test("local, delegated and replicated turns count once without transcript data", () => {
  const original = reports("a", [row]);
  const replica = reports("b", [{ ...row, sharedProject: "sync" }]);
  const fork = reports("a", [{ ...row, id: "new-id", branch: "review" }]);
  const all = deduplicate([...replica, ...original, ...fork]);
  expect(all).toHaveLength(2);
  expect(all.map((r) => r.key)).toEqual([
    "Codex / model-a",
    "Claude Code / sonnet",
  ]);
  expect(all.map((r) => r.source)).toEqual(["local", "local"]);
  expect(replica[0].source).toBe("shared");
  expect(reports("a", [{ ...row, usageSource: "runner" }])[0].source).toBe(
    "runner",
  );
  expect(JSON.stringify(all)).not.toContain("secret");
  expect(JSON.stringify(all)).not.toContain("private");
  expect(totals(all.map((r) => r.usage))).toEqual({
    input: 53,
    cached: 18,
    output: 9,
  });
  expect(cost(all[0].usage).missing).toBe(1);
  expect(cost(all[1].usage)).toEqual({ missing: 0, estimated: 0, reported: 0 });
});
test("date windows include empty local days, bound long ranges and retain distinct reports", () => {
  const from = localDate("2025-03-08");
  const rows = reports("a", [row, { ...row, at: +localDate("2025-03-10") }]);
  const days = buckets(rows, "2025-03-08", "2025-03-10");
  expect(days.map((d) => d.records.length)).toEqual([2, 0, 2]);
  expect(previousDay(-2, from)).toBe("2025-03-10");
  const long = buckets(rows, "2020-01-01", "2026-03-01");
  expect(long.length).toBeLessThanOrEqual(32);
  expect(long.flatMap((d) => d.records)).toHaveLength(4);
  expect(buckets(rows, "2025-03-10", "2025-03-08")).toHaveLength(0);
});

test("preserves model identifiers and deduplicates within the selected workspace", () => {
  const keys = ["vendor/model", "sonnet[1m]", "model@date"];
  const entries = reports("a", [
    {
      ...row,
      events: keys.map((model) => ({
        ...row.events[0],
        usage: { model, input_tokens: 10 },
      })),
    },
  ]);
  expect(entries.map((r) => r.key)).toEqual(keys.map((m) => "Codex / " + m));
  const partial = entries[0],
    full = {
      ...partial,
      branch: "review",
      usage: { ...partial.usage, total_cost_usd: 0.23 },
    };
  expect(deduplicate([partial, full])).toEqual([full]);
  expect(deduplicate([full, partial])).toEqual([full]);
  expect(deduplicate([full, partial], "main")).toEqual([partial]);
});
test("retry discards incomplete batches and rejects repeated failures", async () => {
  let runs = 0;
  const read = async function* () {
    yield [row];
    if (!runs++) throw Error("missing");
  };
  expect(await savedReports("a", read, () => true)).toEqual(
    reports("a", [row]),
  );
  expect(runs).toBe(2);
  const broken = async function* () {
    yield [row];
    throw Error("missing");
  };
  await expect(savedReports("a", broken, () => true)).rejects.toThrow(
    "missing",
  );
});

test("report destinations require a unique local workspace, profile, thread and matching visibility", () => {
  const usageTarget = (
    r: ReturnType<typeof reports>[number],
    ...args: Parameters<typeof chatLookup>
  ) => chatLookup(...args)(r);
  const chat = { id: row.thread, title: "Counter height", branch: "main" };
  const workspaces = [{ path: "here", branch: "main" }];
  const [r] = reports("project", [row], [chat]);
  expect(r.title).toBe(chat.title);
  expect(usageTarget(r, "project", [chat], workspaces)).toEqual({
    root: "here",
    thread: row.thread,
  });
  expect(usageTarget(r, "profile", [chat], workspaces)).toBeUndefined();
  expect(usageTarget(r, "project", [], workspaces)).toBeUndefined();
  expect(usageTarget(r, "project", [chat], [])).toBeUndefined();
  expect(
    usageTarget(r, "project", [chat], [...workspaces, ...workspaces]),
  ).toBeUndefined();
  expect(
    usageTarget(r, "project", [{ ...chat, branch: "archive" }], workspaces),
  ).toBeUndefined();
  expect(
    usageTarget(r, "project", [{ ...chat, privateChat: true }], workspaces),
  ).toBeUndefined();
});
test("private chat reports stay distinct across local, legacy and saved data", async () => {
  const chats = [
    {
      id: row.thread,
      branch: row.branch,
      title: "Private review",
      privateChat: true,
    },
  ];
  const fromChat = reports("project", [row], chats);
  const fromMessage = reports("project", [{ ...row, privateChat: true }]);
  const original = reports("project", [row]);
  const saved = await savedReports(
    "project",
    async function* (_, notify) {
      notify(chats);
      yield [row];
    },
    () => true,
  );
  expect(saved).toEqual(fromChat);
  expect(fromMessage.every((r) => r.source === "private")).toBe(true);
  expect(fromChat.every((r) => r.source === "private")).toBe(true);
  expect(JSON.stringify(saved)).not.toContain("secret");
  const rows = deduplicate([...original, ...fromChat]);
  expect(rows).toHaveLength(4);
  expect(conversations(rows)).toHaveLength(2);
  expect(conversations(original)).toHaveLength(1);
  expect(conversations([...original, ...reports("other", [row])])).toHaveLength(
    2,
  );
});

test("zero and unpriced reports remain distinct when applying current manual rates", () => {
  const tokens = {
    input_tokens: 70,
    cached_input_tokens: 20,
    output_tokens: 10,
  };
  const rates = { input: "2", cached: "1", output: "3" };
  expect(cost(tokens).missing).toBe(1);
  expect(cost(tokens, { ...rates, cached: "" }).missing).toBe(1);
  expect(cost(tokens, rates).estimated).toBeCloseTo(0.00015, 8);
  expect(cost({ ...tokens, total_cost_usd: 0 }, rates)).toEqual({
    reported: 0,
    estimated: 0,
    missing: 0,
  });
  expect(cost({ ...tokens, total_cost_usd: 0.03 }, rates)).toEqual({
    reported: 0.03,
    estimated: 0,
    missing: 0,
  });
});

test("an openable local copy links to the original usage without losing reported price", () => {
  const [local] = reports(
    "here",
    [row],
    [{ id: row.thread, title: "Counter", branch: row.branch }],
  );
  const original = {
    ...local,
    project: "archive",
    thread: "prior",
    usage: { ...local.usage, total_cost_usd: 1.75 },
  };
  for (const pair of [
    [local, original],
    [original, local],
  ]) {
    const [result] = deduplicate(pair, "", (r) => r.project === "here");
    expect(result.project).toBe("here");
    expect(result.thread).toBe(row.thread);
    expect(result.usage.total_cost_usd).toBe(1.75);
  }
  expect(reports("here", [{ ...row, privateChat: true }], [])[0].source).toBe(
    "private",
  );
});

test("cache writes need a rate of their own unless the CLI reported a price", () => {
  const usage = {
    input_tokens: 1000000,
    cache_read_input_tokens: 500000,
    cache_creation_input_tokens: 250000,
    output_tokens: 100000,
  };
  const base = { input: "2", cached: "0.5", output: "10" };
  expect(cost(usage, base).missing).toBe(1);
  expect(cost(usage, { ...base, write: "0" }).estimated).toBe(3.25);
  expect(cost(usage, { ...base, write: "3" }).estimated).toBe(4);
  expect(cost({ ...usage, total_cost_usd: 0 }, base)).toEqual({
    reported: 0,
    estimated: 0,
    missing: 0,
  });
  expect(cost({ ...usage, total_cost_usd: 0.008 }, base).reported).toBe(0.008);
});

test("incomplete or contradictory token fields prevent estimates and prefer a complete replica", () => {
  const rates = { input: "1", output: "2", cached: "3", write: "4" };
  for (const usage of [
    { input_tokens: 1 },
    { output_tokens: 2 },
    { input_tokens: 1, output_tokens: 2, cached_input_tokens: 5 },
    {
      input_tokens: 5,
      output_tokens: 2,
      cached_input_tokens: 2,
      cache_read_input_tokens: 2,
    },
    { input_tokens: 1, output_tokens: 0, cache_creation_input_tokens: -1 },
    { input_tokens: 1, output_tokens: 0, cache_read_input_tokens: "x" },
  ]) {
    expect(cost(usage, rates)).toEqual({
      reported: 0,
      estimated: 0,
      missing: 1,
    });
    expect(cost({ ...usage, total_cost_usd: 0.03 }, rates).reported).toBe(0.03);
    const [bad] = reports("a", [
      { ...row, events: [{ ...row.events[0], usage }] },
    ]);
    expect(bad.incomplete).toBe(true);
    const [good] = reports("a", [row]);
    expect(deduplicate([bad, good])).toEqual([good]);
  }
});

test("a stopped lead and repeated specialist turns count once per emitted report", () => {
  const m = {
    ...row,
    state: "interrupted" as const,
    events: [...row.events, ...row.events],
  };
  const local = reports("studio", [m]);
  const shared = reports("team", [{ ...m, sharedProject: "team" }]);
  const rows = deduplicate([...shared, ...local]);
  expect(rows).toHaveLength(4);
  expect(rows.every((r) => r.stopped === "interrupted")).toBe(true);
  expect(rows.filter((r) => r.specialist).map((r) => r.provider)).toEqual([
    "Claude Code",
    "Claude Code",
  ]);
  expect(rows.every((r) => r.source === "local")).toBe(true);
  expect(reports("studio", [{ ...row, state: "failed", events: [] }])).toEqual(
    [],
  );
});

test("a shared replica cannot rewrite a local report or its link", () => {
  const [own] = reports("local", [
    {
      ...row,
      events: [
        { ...row.events[0], usage: { model: "model-a", input_tokens: 1 } },
      ],
    },
  ]);
  const [remote] = reports("remote", [
    {
      ...row,
      sharedProject: "other",
      events: [
        {
          ...row.events[0],
          usage: {
            model: "model-a",
            input_tokens: 1,
            output_tokens: 1,
            total_cost_usd: 2,
          },
        },
      ],
    },
  ]);
  for (const rows of [
    [own, remote],
    [remote, own],
  ]) {
    expect(deduplicate(rows, "", (r) => r.project === "remote")).toEqual([own]);
  }
});
test("malformed fields never count as a price and tie breaks preserve interrupted state", () => {
  const [bad] = reports("a", [
    {
      ...row,
      events: [
        {
          ...row.events[0],
          usage: {
            cached_input_tokens: -1,
            output_tokens: "missing",
            total_cost_usd: -4,
          },
        },
      ],
    },
  ]);
  expect(bad.usage).toEqual({});
  expect(bad.incomplete).toBe(true);
  const stopped = { ...bad, stopped: "interrupted" as const };
  expect(deduplicate([bad, stopped])).toEqual([stopped]);
  expect(deduplicate([stopped, bad])).toEqual([stopped]);
  expect(
    reports("a", [
      { ...row, events: [{ ...row.events[0], usage: { other: "absent" } }] },
    ]),
  ).toEqual([]);
});

test("matching local chat links are stable across load order", () => {
  const [own] = reports("here", [row]);
  const other = { ...own, thread: "other" };
  const original = {
    ...own,
    project: "archive",
    usage: { ...own.usage, total_cost_usd: 0.33 },
  };
  const pick = (group: (typeof own)[]) =>
    deduplicate(group, "", (r) => r.project === "here");
  expect(pick([own, other, original])).toEqual(pick([original, other, own]));
});
