import { test, expect } from "bun:test";
import {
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
