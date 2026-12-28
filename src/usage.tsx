import { useState } from "react";
import { JsonTree } from "./JsonTree";
import type { Message } from "./state";

export function totals(records: unknown[]) {
  const count = (key: string) =>
    records.reduce<number>((total, r) => {
      const n = (r as Record<string, unknown>)?.[key];
      return typeof n === "number" && Number.isSafeInteger(n) && n >= 0
        ? total + n
        : total;
    }, 0);
  const read = count("cache_read_input_tokens");
  return {
    input: count("input_tokens") + read + count("cache_creation_input_tokens"),
    cached: count("cached_input_tokens") + read,
    output: count("output_tokens"),
  };
}

function Counts({ records }: { records: unknown[] }) {
  const { input, output, cached } = totals(records);
  return (
    <span>
      {input.toLocaleString()} input ({cached.toLocaleString()} cached),{" "}
      {output.toLocaleString()} output
    </span>
  );
}

export function Usage({ report }: { report: unknown }) {
  return (
    <details>
      <summary>
        Tokens: <Counts records={[report]} />
        {reported(report) !== undefined && " / " + usd(reported(report)!)}
      </summary>
      <JsonTree value={report} />
    </details>
  );
}

type Rate = { input: string; cached: string; output: string };
const empty: Rate = { input: "", cached: "", output: "" };
const rateStore = "shed.rates.1";
const usd = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
function reported(value: unknown) {
  const n = (value as { total_cost_usd?: unknown })?.total_cost_usd;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
}
export function cost(value: unknown, rate?: Rate) {
  const price = reported(value);
  if (price !== undefined) return { reported: price, estimated: 0, missing: 0 };
  const { input, output, cached } = totals([value]);
  const used = { input: Math.max(input - cached, 0), cached, output };
  let estimate = 0;
  for (const key of Object.keys(used) as (keyof Rate)[]) {
    if (!used[key]) continue;
    const unit = rate?.[key];
    if (!unit?.trim() || !Number.isFinite(+unit) || +unit < 0)
      return { reported: 0, estimated: 0, missing: 1 };
    estimate += (used[key] * Number(unit)) / 1000000;
  }
  return {
    reported: 0,
    estimated: estimate,
    missing: input + output === 0 ? 1 : 0,
  };
}
function loadRates(): Record<string, Rate> {
  try {
    return JSON.parse(localStorage.getItem(rateStore) || "{}") || {};
  } catch {
    return {};
  }
}
export function UsageSummary({ messages }: { messages: Message[] }) {
  const [days, range] = useState(30);
  const [branch, scope] = useState("");
  const [selected, select] = useState("");
  const [rates, save] = useState(loadRates);
  const reports = messages
    .filter((m) => m.role === "assistant")
    .flatMap((m) =>
      m.events.flatMap((e) => {
        if (!e.usage) return [];
        const provider =
          /^(Codex|Claude Code) usage$/i.exec(e.text)?.[1] || m.author;
        const model = (e.usage as { model?: unknown }).model;
        const key =
          provider + " / " + (typeof model === "string" ? model : "Default");
        return [{ key, branch: m.branch, at: m.at, usage: e.usage }];
      }),
    );
  const models = [...new Set(reports.map((r) => r.key))];
  const branches = [...new Set(reports.map((r) => r.branch))];
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - days + 1);
  const rows = reports.filter(
    (r) =>
      (!days || r.at >= +from) &&
      (!branch || r.branch === branch) &&
      (!selected || r.key === selected),
  );
  const counts = totals(rows.map((r) => r.usage));
  const byModel = new Map<string, typeof reports>();
  let actual = 0,
    estimate = 0,
    missing = 0;
  for (const r of rows) {
    const fee = cost(r.usage, rates[r.key]);
    actual += fee.reported;
    estimate += fee.estimated;
    missing += fee.missing;
    if (!byModel.has(r.key)) byModel.set(r.key, []);
    byModel.get(r.key)!.push(r);
  }
  return (
    <section className="usageStats">
      <h3>Usage and cost</h3>
      <small>
        Saved project conversations, including shared reports and delegated
        work. CLI costs are usage values, not your subscription bill.
      </small>
      {reports.length === 0 ? (
        <p>No usage reported yet.</p>
      ) : (
        <>
          <div className="usageFilters">
            <select
              aria-label="Usage period"
              value={days}
              onChange={(e) => range(+e.target.value)}
            >
              {[1, 7, 30, 0].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "Today" : n ? "Last " + n + " days" : "All time"}
                </option>
              ))}
            </select>
            <select
              aria-label="Usage workspace"
              value={branch}
              onChange={(e) => scope(e.target.value)}
            >
              <option value="">All workspaces</option>
              {branches.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
            <select
              aria-label="Usage model"
              value={selected}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">All models</option>
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="usageGrid">
            <div>
              <small>Tokens</small>
              <strong>{(counts.input + counts.output).toLocaleString()}</strong>
            </div>
            <div>
              <small>Cached input</small>
              <strong>
                {counts.input
                  ? Math.round((counts.cached / counts.input) * 100) + "%"
                  : "-"}
              </strong>
            </div>
            <div>
              <small>Known cost</small>
              <strong>
                {missing === rows.length ? "-" : usd(actual + estimate)}
              </strong>
            </div>
          </div>
          <small>
            {rows.length} reports / {usd(actual)} CLI reported / {usd(estimate)}{" "}
            estimated
          </small>
          {missing > 0 && (
            <p>
              {missing} unpriced. Set rates below to estimate missing costs.
            </p>
          )}
          {[...byModel].map(([key, group]) => {
            const values = group.map((r) => r.usage);
            const usage = totals(values);
            const rate = rates[key] || empty;
            const fees = values.map((v) => cost(v, rate));
            return (
              <details key={key} className="serverTool">
                <summary>
                  {key} / {group.length} reports
                </summary>
                <Counts records={values} />
                <p>
                  {fees.every((f) => f.missing)
                    ? "Cost unavailable"
                    : usd(
                        fees.reduce((s, f) => s + f.reported + f.estimated, 0),
                      ) + " known cost"}{" "}
                  / {usage.cached.toLocaleString()} cached tokens
                </p>
                <small>
                  Local USD per million tokens. Estimates use current rates for
                  all unpriced reports. Input includes cache writes.
                </small>
                <div className="usageFilters">
                  {(["input", "cached", "output"] as const).map((k) => (
                    <label key={k}>
                      {k === "cached"
                        ? "Cache read"
                        : k === "input"
                          ? "Input"
                          : "Output"}
                      <input
                        type="number"
                        step="any"
                        min={0}
                        placeholder="Unset"
                        value={rate[k]}
                        onChange={(e) => {
                          const next = {
                            ...rates,
                            [key]: { ...rate, [k]: e.target.value },
                          };
                          localStorage.setItem(rateStore, JSON.stringify(next));
                          save(next);
                        }}
                      />
                    </label>
                  ))}
                </div>
                <details>
                  <summary>Latest report</summary>
                  <JsonTree value={values.at(-1)} />
                </details>
              </details>
            );
          })}
        </>
      )}
    </section>
  );
}
