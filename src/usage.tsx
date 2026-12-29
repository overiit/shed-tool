import { useEffect, useMemo, useState } from "react";
import { JsonTree } from "./JsonTree";
import { messageBatches, type Message } from "./state";
import { leaf } from "./native";
import {
  buckets,
  dateKey,
  deduplicate,
  localDate,
  previousDay,
  reports,
  type Report,
} from "./usage-history";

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
    if (
      typeof unit !== "string" ||
      !unit.trim() ||
      !Number.isFinite(+unit) ||
      +unit < 0 ||
      !Number.isFinite(used[key] * Number(unit))
    )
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
type Rates = Record<string, Rate>;
type Metric = "Tokens" | "Reports" | "Cost";
function summarize(rows: Report[], rates: Rates) {
  const values = rows.map((r) => r.usage);
  const tokens = totals(values);
  let actual = 0,
    estimate = 0,
    reportedCount = 0,
    missing = 0;
  for (const row of rows) {
    const fee = cost(row.usage, rates[row.key]);
    actual += fee.reported;
    if (reported(row.usage) !== undefined) reportedCount++;
    estimate += fee.estimated;
    missing += fee.missing;
  }
  return {
    ...tokens,
    total: tokens.input + tokens.output,
    actual,
    reportedCount,
    estimate,
    missing,
    count: rows.length,
  };
}
type Summary = ReturnType<typeof summarize>;
const noCost = (s: Summary) => !s.count || s.missing === s.count;
const amount = (s: Summary) =>
  noCost(s) ? "Unavailable" : usd(s.actual + s.estimate);
const day = (key: string) =>
  localDate(key).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
function Trend({
  rows,
  from,
  to,
  rates,
  select,
}: {
  rows: Report[];
  from: string;
  to: string;
  rates: Rates;
  select: (a: string, b: string) => void;
}) {
  const [metric, setMetric] = useState<Metric>("Tokens");
  const [hover, setHover] = useState<number>();
  const labels =
    metric === "Tokens"
      ? ["Input", "Cache read", "Output"]
      : metric === "Cost"
        ? ["Reported", "Estimated"]
        : ["Reports"];
  const groups = buckets(rows, from, to).map(({ start, end, records }) => {
    const s = summarize(records, rates);
    const parts =
      metric === "Tokens"
        ? [Math.max(0, s.input - s.cached), s.cached, s.output]
        : metric === "Cost"
          ? [s.actual, s.estimate]
          : [s.count];
    const total = parts.reduce((a, b) => a + b, 0);
    const title = day(start) + (end === start ? "" : " - " + day(end));
    const hint =
      title +
      " / " +
      (metric === "Cost" && noCost(s)
        ? s.count
          ? "Cost unavailable"
          : "No reports"
        : parts
            .map(
              (n, i) =>
                labels[i] +
                " " +
                (metric === "Cost" ? usd(n) : n.toLocaleString()),
            )
            .join(" / "));
    return { start, end, parts, total, hint, title, s };
  });
  const highest = Math.max(0, ...groups.map((g) => g.total));
  const peak = groups.find((g) => g.total === highest && g.s.count);
  const active = groups[hover ?? -1] ?? peak ?? groups.at(-1);
  return (
    <section className="usageChart" aria-label="Usage over time">
      <header className="row wrap">
        <strong>Activity</strong>
        <small className="grow">
          {highest > 0
            ? "Peak " +
              (metric === "Cost" ? usd(highest) : highest.toLocaleString())
            : ""}
        </small>
        <div>
          {(["Tokens", "Reports", "Cost"] as const).map((item) => (
            <button
              key={item}
              aria-pressed={metric === item}
              onClick={() => setMetric(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </header>
      <div className="usageBars" onMouseLeave={() => setHover(undefined)}>
        {groups.map(({ start, end, parts, total, hint, s }, i) => (
          <button
            type="button"
            key={start}
            tabIndex={s.count ? 0 : -1}
            aria-label={hint}
            aria-pressed={active?.start === start}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(undefined)}
            onClick={() => {
              if (s.count) select(start, end);
            }}
            aria-disabled={!s.count}
          >
            {parts.map((part, j) => (
              <span
                key={j}
                className={"series" + j}
                style={{
                  height: highest ? (part / highest) * 100 + "%" : 0,
                  minHeight: part ? 1 : 0,
                }}
              />
            ))}
            {!total && <span className="noData" />}
          </button>
        ))}
      </div>
      <div className="usageAxis">
        <span>{day(from)}</span>
        <span>
          {from.slice(0, 4) !== to.slice(0, 4)
            ? from.slice(0, 4) + " - " + to.slice(0, 4)
            : to.slice(0, 4)}
        </span>
        <span>{day(to)}</span>
      </div>
      <div className="usageLegend">
        {active?.hint.split(" / ").map((label, i) => (
          <span key={label}>
            {i > 0 && <i className={"series" + (i - 1)} />}
            {label}
          </span>
        ))}
      </div>
    </section>
  );
}

function useProjects(
  project: string,
  messages: Message[],
  projects: string[],
  filter: string,
) {
  const [other, store] = useState<{
    loaded: string;
    rows: Report[];
    failed: number;
  }>();
  const wanted = JSON.stringify(
    filter === project
      ? []
      : [...new Set(projects)].filter(
          (p) => p !== project && (!filter || filter === p),
        ),
  );
  useEffect(() => {
    let active = true;
    if (wanted === "[]") return;
    const load = async () => {
      const rows: Report[] = [];
      let failed = 0;
      for (const path of JSON.parse(wanted) as string[]) {
        if (!active) return;
        try {
          for await (const batch of messageBatches(path)) {
            if (!active) return;
            rows.push(...reports(path, batch));
          }
        } catch {
          failed++;
        }
      }
      if (active) store({ loaded: wanted, rows, failed });
    };
    void load();
    return () => {
      active = false;
    };
  }, [wanted]);
  const local = useMemo(
    () => reports(project, messages),
    [project, messages, messages.length, messages.at(-1)?.events.length],
  );
  const loaded = other?.loaded === wanted;
  const combined = [
    ...(!filter || filter === project ? local : []),
    ...(loaded ? other.rows : []),
  ];
  return {
    rows: deduplicate(combined),
    loading: wanted !== "[]" && !loaded,
    failed: loaded ? other.failed : 0,
  };
}

export function UsageSummary({
  project,
  projects,
  messages,
}: {
  messages: Message[];
  project: string;
  projects: string[];
}) {
  const [period, range] = useState("30");
  const [branch, scope] = useState("");
  const [selected, select] = useState("");
  const [provider, chooseProvider] = useState("");
  const [filter, chooseProject] = useState(project);
  const [source, chooseSource] = useState("local");
  const [rates, save] = useState(loadRates);
  const [start, setStart] = useState(previousDay(29)),
    [end, setEnd] = useState(previousDay(0));
  const history = useProjects(project, messages, projects, filter);
  const options = [...new Set([project, ...projects])];
  const models = [
    ...new Set(
      history.rows
        .filter((r) => !provider || provider === r.provider)
        .map((r) => r.key),
    ),
  ].sort();
  const branches = [...new Set(history.rows.map((r) => r.branch))].sort();
  const custom = period === "custom";
  const from = custom
    ? start
    : period === "0"
      ? dateKey(new Date(history.rows[0]?.at ?? Date.now()))
      : previousDay(+period - 1);
  const to = custom ? end : previousDay(0);
  const lower = +localDate(from),
    upper = +localDate(previousDay(-1, localDate(to)));
  const matching = history.rows.filter(
    (r) =>
      r.at >= lower &&
      r.at < upper &&
      (!branch || r.branch === branch) &&
      (!provider || r.provider === provider) &&
      (!selected || r.key === selected),
  );
  const rows = matching.filter((r) => !source || r.source === source);
  const aggregate = summarize(rows, rates);
  const grouped = new Map<string, Report[]>();
  for (const r of rows) {
    if (!grouped.has(r.key)) grouped.set(r.key, []);
    grouped.get(r.key)!.push(r);
  }
  const reset = () => {
    range("30");
    scope("");
    select("");
    chooseProvider("");
    chooseProject(project);
    chooseSource("local");
  };
  return (
    <section className="usageStats">
      <div className="usageFilters">
        <select
          aria-label="Usage project"
          value={filter}
          onChange={(e) => {
            chooseProject(e.target.value);
            scope("");
            select("");
          }}
        >
          <option value="">All projects</option>
          {options.map((path, i) => (
            <option value={path} key={path}>
              {leaf(path)}
              {path === project
                ? " (current)"
                : options.some((p, j) => j !== i && leaf(p) === leaf(path))
                  ? " (" + (i + 1) + ")"
                  : ""}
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
          aria-label="Usage period"
          value={period}
          onChange={(e) => range(e.target.value)}
        >
          {[1, 7, 30, 90, 0].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? "Today" : n ? "Last " + n + " days" : "All time"}
            </option>
          ))}
          <option value="custom">Custom dates</option>
        </select>
        <select
          aria-label="Usage provider"
          value={provider}
          onChange={(e) => {
            chooseProvider(e.target.value);
            select("");
          }}
        >
          <option value="">All providers</option>
          {["Codex", "Claude Code", "Other"]
            .filter(
              (p) =>
                p !== "Other" || history.rows.some((r) => r.provider === p),
            )
            .map((p) => (
              <option key={p}>{p}</option>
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
        <select
          aria-label="Usage source"
          value={source}
          onChange={(e) => chooseSource(e.target.value)}
        >
          <option value="local">This computer</option>
          <option value="runner">Runner jobs</option>
          <option value="shared">Shared history</option>
          <option value="">All sources</option>
        </select>
      </div>
      {custom && (
        <div className="usageFilters">
          <label>
            From
            <input
              type="date"
              value={start}
              max={end}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            Through
            <input
              type="date"
              value={end}
              min={start}
              max={previousDay(0)}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
          <button onClick={reset}>Reset filters</button>
        </div>
      )}
      {history.loading ? (
        <p role="status">Reading saved reports...</p>
      ) : !from || !to || from > to ? (
        <p role="alert">Choose a valid date range.</p>
      ) : !rows.length ? (
        <div className="usageEmpty">
          <strong>No usage for these filters</strong>
          <p>
            {matching.length
              ? "Reports from other sources are available."
              : "Only saved Shed conversations with usage reports appear here."}
          </p>
          {matching.length > 0 && (
            <button className="outline" onClick={() => chooseSource("")}>
              Show all sources
            </button>
          )}
          <button onClick={reset}>Reset filters</button>
        </div>
      ) : (
        <>
          <div className="usageGrid">
            <div>
              <small>Total tokens</small>
              <strong>{aggregate.total.toLocaleString()}</strong>
            </div>
            <div>
              <small>Cached input</small>
              <strong>
                {aggregate.input
                  ? Math.round((100 * aggregate.cached) / aggregate.input) + "%"
                  : "-"}
              </strong>
            </div>
            <div>
              <small>Reports</small>
              <strong>{aggregate.count.toLocaleString()}</strong>
            </div>
            <div>
              <small>Known cost</small>
              <strong>{amount(aggregate)}</strong>
            </div>
          </div>
          <Trend
            rows={rows}
            from={from}
            to={to}
            rates={rates}
            select={(a, b) => {
              setStart(a);
              setEnd(b);
              range("custom");
            }}
          />
          <small>
            {aggregate.reportedCount > 0 &&
              usd(aggregate.actual) + " reported. "}
            {aggregate.reportedCount + aggregate.missing < aggregate.count &&
              usd(aggregate.estimate) + " estimated. "}
            {aggregate.missing > 0 &&
              aggregate.missing +
                " unpriced. Set model rates below to estimate missing costs."}
          </small>
          <h3>Models</h3>
          {[...grouped].map(([key, group]) => {
            const values = group.map((r) => r.usage);
            const rate = rates[key] || empty;
            const s = summarize(group, rates);
            return (
              <details key={key} className="serverTool">
                <summary>
                  {key} / {group.length}{" "}
                  {group.length === 1 ? "report" : "reports"}{" "}
                  <span>{s.total.toLocaleString()} tokens</span>
                </summary>
                <Counts records={values} />
                <p>
                  {noCost(s) ? "Cost unavailable" : amount(s) + " known cost"} /{" "}
                  {s.cached.toLocaleString()} cached tokens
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
      {history.failed > 0 && (
        <p role="alert">Some project history could not be loaded.</p>
      )}
      <small>
        Saved Shed conversations, by local date. Shared history includes older
        synced reports without a confirmed device. Costs reflect usage, not
        subscription bills.
      </small>
    </section>
  );
}
