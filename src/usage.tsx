import { useEffect, useMemo, useState, useRef } from "react";
import { JsonTree } from "./JsonTree";
import { messageBatches, type Message, type Chat } from "./state";
import { leaf } from "./native";
import {
  conversations,
  chatLookup,
  buckets,
  dateKey,
  deduplicate,
  localDate,
  previousDay,
  reports,
  readUsage,
  savedReports,
  type Report,
  type UsageRecord,
} from "./usage-history";

function counts(records: Report["usage"][]) {
  let input = 0,
    cached = 0,
    write = 0,
    output = 0;
  for (const u of records) {
    const read = u.cache_read_input_tokens ?? 0;
    input +=
      (u.input_tokens ?? 0) + read + (u.cache_creation_input_tokens ?? 0);
    cached += read + (u.cached_input_tokens ?? 0);
    write += u.cache_creation_input_tokens ?? 0;
    output += u.output_tokens ?? 0;
  }
  return { input, cached, write, output };
}
export function totals(records: unknown[]) {
  const { input, cached, output } = counts(
    records.map((r) => readUsage(r).usage),
  );
  return { input, cached, output };
}
function Counts({ records }: { records: Report["usage"][] }) {
  const { input, output, cached, write } = counts(records);
  const one = records.length === 1 ? records[0] : undefined;
  const inputs =
    one && one.input_tokens === undefined && !input
      ? "Input unavailable"
      : input.toLocaleString() + " input";
  const outputs =
    one && one.output_tokens === undefined
      ? "output unavailable"
      : output.toLocaleString() + " output";
  return (
    <span>
      {inputs}
      {(cached > 0 || write > 0) &&
        " (" +
          [
            cached > 0 && cached.toLocaleString() + " read from cache",
            write > 0 && write.toLocaleString() + " written to cache",
          ]
            .filter(Boolean)
            .join(", ") +
          ")"}
      , {outputs}
    </span>
  );
}
export function Usage({ report }: { report: unknown }) {
  const { usage, incomplete } = readUsage(report);
  return (
    <details>
      <summary>
        {incomplete ? "Known tokens: " : "Tokens: "}
        <Counts records={[usage]} />
        {usage.total_cost_usd !== undefined &&
          " / " + usd(usage.total_cost_usd)}
      </summary>
      <JsonTree value={usage} />
    </details>
  );
}
const rateFields = {
  input: "Input",
  cached: "Cache read",
  write: "Cache write",
  output: "Output",
};
type Rate = Partial<Record<keyof typeof rateFields, string>>;
const empty: Rate = { input: "", cached: "", output: "" };
const rateStore = "shed.rates.1";
const usd = (n: number) =>
  n > 0 && n < 0.0001
    ? "<$0.0001"
    : n.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 4,
      });
export function cost(value: unknown, rate?: Rate) {
  return priceReport(readUsage(value), rate);
}
function priceReport(
  { usage, incomplete }: Pick<Report, "usage" | "incomplete">,
  rate?: Rate,
) {
  if (usage.total_cost_usd !== undefined)
    return { reported: usage.total_cost_usd, estimated: 0, missing: 0 };
  if (incomplete) return { reported: 0, estimated: 0, missing: 1 };
  const { input, output, cached, write } = counts([usage]);
  const used = {
    input: Math.max(input - cached - write, 0),
    cached,
    write,
    output,
  };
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
  const tokens = counts(values);
  let actual = 0,
    estimate = 0,
    reportedCount = 0,
    missing = 0,
    needRates = 0,
    partial = 0,
    specialists = 0,
    stopped = 0;
  for (const row of rows) {
    const fee = priceReport(
      row,
      row.key.endsWith(" / Unknown model") ? undefined : rates[row.key],
    );
    actual += fee.reported;
    if (row.usage.total_cost_usd !== undefined) reportedCount++;
    estimate += fee.estimated;
    missing += fee.missing;
    if (
      fee.missing &&
      !row.incomplete &&
      !row.key.endsWith(" / Unknown model") &&
      Object.values(row.usage).some((n) => n > 0)
    )
      needRates++;
    if (row.incomplete) partial++;
    if (row.specialist) specialists++;
    if (row.stopped) stopped++;
  }
  return {
    ...tokens,
    total: tokens.input + tokens.output,
    actual,
    reportedCount,
    estimate,
    missing,
    needRates,
    count: rows.length,
    partial,
    specialists,
    stopped,
  };
}
type Summary = ReturnType<typeof summarize>;
const noCost = (s: Summary) => !s.count || s.missing === s.count;
const amount = (s: Summary) =>
  noCost(s) ? "Unavailable" : usd(s.actual + s.estimate);
function costLabel(summary: Summary) {
  if (noCost(summary)) return "Cost";
  if (summary.missing) return "Partial cost";
  if (summary.reportedCount === summary.count) return "Reported cost";
  if (!summary.reportedCount) return "Estimated cost";
  return "Reported + estimated";
}
function costText(summary: Summary) {
  return noCost(summary)
    ? "Cost unavailable"
    : amount(summary) + " " + costLabel(summary).toLowerCase();
}
const day = (key: string) =>
  localDate(key).toLocaleDateString(undefined, {
    year: +key.slice(0, 4) === new Date().getFullYear() ? undefined : "numeric",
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
      ? ["Input", "Cache read", "Output", "Cache write"]
      : metric === "Cost"
        ? ["Reported", "Estimated"]
        : ["Reports"];
  const groups = buckets(rows, from, to).map(({ start, end, records }) => {
    const s = summarize(records, rates);
    const parts =
      metric === "Tokens"
        ? [
            Math.max(0, s.input - s.cached - s.write),
            s.cached,
            s.output,
            s.write,
          ]
        : metric === "Cost"
          ? [s.actual, s.estimate]
          : [s.count];
    const total = parts.reduce((a, b) => a + b, 0);
    const title = day(start) + (end === start ? "" : " - " + day(end));
    const legend: { text: string; series?: number }[] = [{ text: title }];
    if (!s.count) legend.push({ text: "No reports" });
    else if (metric === "Cost" && noCost(s))
      legend.push({ text: "Cost unavailable" });
    else {
      parts.forEach((value, i) => {
        if (metric === "Tokens" && i === 3 && !value) return;
        if (
          metric === "Cost" &&
          !(i ? s.count - s.missing - s.reportedCount : s.reportedCount)
        )
          return;
        legend.push({
          text:
            labels[i] +
            " " +
            (metric === "Cost" ? usd(value) : value.toLocaleString()),
          series: i,
        });
      });
      if (metric === "Tokens" && s.partial)
        legend.push({ text: "Incomplete token counts" });
      if (metric === "Cost" && s.missing)
        legend.push({ text: s.missing + " unpriced" });
    }
    const hint = legend.map((l) => l.text).join(" / ");
    return { start, end, parts, total, hint, legend, s };
  });
  const single = groups.length === 1;
  const highest = Math.max(0, ...groups.map((g) => g.total));
  const peak = groups.find((g) => g.total === highest && g.s.count);
  const active = groups[hover ?? -1] ?? peak ?? groups.at(-1);
  return (
    <section className="usageChart" aria-label="Usage over time">
      <header className="row wrap">
        <strong>Activity</strong>
        <small className="grow">
          {!single && highest > 0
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
      <div
        className="usageBars"
        data-single={single}
        onMouseLeave={() => setHover(undefined)}
      >
        {groups.map(({ start, end, parts, total, hint, s }, i) => (
          <button
            type="button"
            key={start}
            tabIndex={s.count ? 0 : -1}
            aria-label={hint + (s.count ? " / Inspect conversations" : "")}
            data-active={active?.start === start}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(undefined)}
            onClick={() => {
              if (s.count) select(start, end);
            }}
            data-unpriced={metric === "Cost" && s.count > 0 && noCost(s)}
            aria-disabled={!s.count}
          >
            {parts.map((part, j) => (
              <span
                key={j}
                className={"series" + j}
                style={{
                  [single ? "width" : "height"]: highest
                    ? (part / highest) * 100 + "%"
                    : 0,
                  minHeight: part ? 1 : 0,
                }}
              />
            ))}
            {!total && <span className="noData" />}
          </button>
        ))}
      </div>
      {!single && (
        <div className="usageAxis">
          <span>{day(from)}</span>
          <span>
            {from.slice(0, 4) !== to.slice(0, 4)
              ? from.slice(0, 4) + " - " + to.slice(0, 4)
              : to.slice(0, 4)}
          </span>
          <span>{day(to)}</span>
        </div>
      )}
      <div className="usageLegend">
        {active?.legend.map(({ text, series }) => (
          <span key={text}>
            {series !== undefined && <i className={"series" + series} />}
            {text}
          </span>
        ))}
      </div>
    </section>
  );
}

type ProjectRef = string | { id: string; path: string; title?: string };

function useProjects(
  project: string,
  messages: Message[],
  chats: UsageRecord<Chat>[],
  projects: string[],
  filter: string,
  revision: number,
) {
  const [refresh, reload] = useState(0);
  const [other, store] = useState<{
    loaded: string;
    rows: Report[];
    failed: string[];
    pending: boolean;
  }>();
  const wanted = JSON.stringify(
    projects.filter((p) => p !== project && (!filter || filter === p)),
  );
  useEffect(() => {
    let active = true;
    if (wanted === "[]") {
      store(undefined);
      return;
    }
    const paths = JSON.parse(wanted) as string[];
    const load = async () => {
      let rows: Report[] = [];
      const failed: string[] = [];
      for (const path of paths) {
        if (!active) return;
        try {
          rows = rows.concat(
            await savedReports(path, messageBatches, () => active),
          );
        } catch {
          failed.push(path);
        }
        if (active)
          store({
            loaded: wanted,
            rows,
            failed: [...failed],
            pending: path !== paths.at(-1),
          });
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [wanted, refresh]);
  const chatState = JSON.stringify(
    chats.map((c) => [c.id, c.title, c.branch, c.privateChat]),
  );
  const local = useMemo(
    () => reports(project, messages, chats),
    [project, messages, messages.length, chatState, revision],
  );
  const loaded = other?.loaded === wanted ? other : undefined;
  const rows = useMemo(
    () => [
      ...(!filter || filter === project ? local : []),
      ...(loaded?.rows ?? []),
    ],
    [local, filter, project, loaded],
  );
  return {
    rows,
    loading: wanted !== "[]" && (!loaded || loaded.pending),
    failed: loaded?.failed ?? [],
    refresh: () => {
      store(undefined);
      reload((n) => n + 1);
    },
  };
}

export function UsageSummary({
  project,
  projects,
  messages,
  revision,
  chats,
  workspaces,
  openChat,
}: Navigation & {
  messages: Message[];
  projects: ProjectRef[];
  revision: number;
}) {
  const [previous, remember] = useState<{
    period: string;
    start: string;
    end: string;
  }>();
  const [opened, expand] = useState(false);
  const inspector = useRef<HTMLDetailsElement>(null);
  function focusInspector() {
    requestAnimationFrame(() => {
      inspector.current
        ?.querySelector("summary")
        ?.focus({ preventScroll: true });
      inspector.current?.scrollIntoView({ block: "nearest" });
    });
  }
  const [period, range] = useState("30");
  const [branch, scope] = useState("");
  const [selected, select] = useState("");
  const [provider, chooseProvider] = useState("");
  const [filter, chooseProject] = useState(project);
  const [source, chooseSource] = useState("local");
  const [rates, save] = useState(loadRates);
  const [start, setStart] = useState(previousDay(29)),
    [end, setEnd] = useState(previousDay(0));
  const names = new Map(
    projects.map((p) =>
      typeof p === "string"
        ? ([p, leaf(p)] as const)
        : ([p.id, p.title || leaf(p.path)] as const),
    ),
  );
  if (!names.has(project)) names.set(project, leaf(project));
  const options = [...names.keys()];
  const displayNames = new Map(
    options.map((path, i) => {
      const duplicate = options.some(
        (p, j) => j !== i && names.get(p) === names.get(path),
      );
      const suffix =
        path === project ? " (current)" : duplicate ? " (" + (i + 1) + ")" : "";
      return [path, names.get(path) + suffix];
    }),
  );
  const history = useProjects(
    project,
    messages,
    chats,
    options,
    filter,
    revision,
  );
  const privateOnly = source === "private";
  const hasPrivate =
    privateOnly || history.rows.some((row) => row.source === "private");
  const available = useMemo(
    () => history.rows.filter((r) => (r.source === "private") === privateOnly),
    [history.rows, privateOnly],
  );
  function changeSource(value: string) {
    if ((value === "private") !== privateOnly) {
      scope("");
      select("");
      chooseProvider("");
      expand(false);
    }
    chooseSource(value);
  }
  const lookup = chatLookup(project, chats, workspaces);
  const visibleBranches = JSON.stringify(workspaces.map((w) => w.branch));
  const scoped = useMemo(
    () => deduplicate(available, branch, (r) => !!lookup(r)),
    [available, branch, project, visibleBranches],
  );
  const models = [
    ...new Set(
      available
        .filter((r) => !provider || provider === r.provider)
        .map((r) => r.key),
    ),
  ].sort();
  const branches = [...new Set(available.map((r) => r.branch))].sort();
  const custom = period === "custom";
  const from = custom
    ? start
    : period === "0"
      ? dateKey(new Date(scoped[0]?.at ?? Date.now()))
      : previousDay(+period - 1);
  const to = custom ? end : previousDay(0);
  const lower = +localDate(from),
    upper = +localDate(previousDay(-1, localDate(to)));
  const matching = scoped.filter(
    (r) =>
      r.at >= lower &&
      r.at < upper &&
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
    remember(undefined);
    expand(false);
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
          <option value="">Recent projects</option>
          {options.map((path) => (
            <option value={path} key={path}>
              {displayNames.get(path)}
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
          onChange={(e) => {
            remember(undefined);
            range(e.target.value);
          }}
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
              (p) => p !== "Other" || available.some((r) => r.provider === p),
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
          onChange={(e) => changeSource(e.target.value)}
        >
          <option value="local">This computer</option>
          <option value="runner">Runner jobs</option>
          <option value="shared">Shared history</option>
          <option value="">
            {hasPrivate ? "All except private" : "All sources"}
          </option>
          {hasPrivate && <option value="private">Private chats</option>}
        </select>
      </div>
      {privateOnly && (
        <small>
          Private conversations on this device. Existing copies in other chats
          are counted separately.
        </small>
      )}
      {custom && (
        <div className="usageFilters">
          <label>
            From
            <input
              type="date"
              value={start}
              max={end}
              onChange={(e) => {
                remember(undefined);
                setStart(e.target.value);
              }}
            />
          </label>
          <label>
            Through
            <input
              type="date"
              value={end}
              min={start}
              max={previousDay(0)}
              onChange={(e) => {
                remember(undefined);
                setEnd(e.target.value);
              }}
            />
          </label>
          <button onClick={reset}>Reset filters</button>
        </div>
      )}
      {filter !== project && (
        <div className="row wrap">
          {history.loading ? (
            <small role="status">
              Partial totals. Reading saved reports...
            </small>
          ) : (
            <>
              {history.failed.length > 0 && (
                <span role="alert">
                  Incomplete totals. Could not read{" "}
                  {history.failed.map((id) => names.get(id)).join(", ")}.
                </span>
              )}
              <button onClick={history.refresh}>Refresh history</button>
            </>
          )}
        </div>
      )}
      {!from || !to || from > to ? (
        <p role="alert">Choose a valid date range.</p>
      ) : history.loading && !rows.length ? null : !rows.length ? (
        <div className="usageEmpty">
          <strong>No usage for these filters</strong>
          <p>
            {matching.length
              ? "Reports from other sources are available."
              : "Only saved Shed conversations with usage reports appear here."}
          </p>
          {matching.length > 0 && (
            <button className="outline" onClick={() => chooseSource("")}>
              {hasPrivate ? "Show all except private" : "Show all sources"}
            </button>
          )}
          <button onClick={reset}>Reset filters</button>
        </div>
      ) : (
        <>
          <div className="usageGrid">
            <div>
              <small>
                {aggregate.partial ? "Known tokens" : "Total tokens"}
              </small>
              <strong>{aggregate.total.toLocaleString()}</strong>
            </div>
            <div>
              <small>
                {aggregate.partial ? "Known cache reads" : "Cached input"}
              </small>
              <strong>
                {aggregate.partial
                  ? aggregate.cached.toLocaleString()
                  : aggregate.input
                    ? Math.round((100 * aggregate.cached) / aggregate.input) +
                      "%"
                    : "-"}
              </strong>
            </div>
            <div>
              <small>Reports</small>
              <strong>{aggregate.count.toLocaleString()}</strong>
            </div>
            <div>
              <small>{costLabel(aggregate)}</small>
              <strong>{amount(aggregate)}</strong>
            </div>
          </div>
          <Trend
            rows={rows}
            from={from}
            to={to}
            rates={rates}
            select={(a, b) => {
              if (from !== a || to !== b) {
                if (!previous) remember({ period, start, end });
                setStart(a);
                setEnd(b);
                range("custom");
              }
              expand(true);
              focusInspector();
            }}
          />
          <small>
            {aggregate.reportedCount > 0 &&
              usd(aggregate.actual) + " reported. "}
            {aggregate.reportedCount + aggregate.missing < aggregate.count &&
              usd(aggregate.estimate) + " estimated. "}
            {aggregate.missing > 0 && aggregate.missing + " unpriced. "}
            {aggregate.needRates > 0 &&
              (aggregate.needRates === 1
                ? "One report lacks applicable model rates. "
                : aggregate.needRates +
                  " reports lack applicable model rates. ")}
            {aggregate.specialists > 0 &&
              (aggregate.specialists === 1
                ? "1 specialist report. "
                : aggregate.specialists + " specialist reports. ")}
            {aggregate.stopped > 0 &&
              (aggregate.stopped === 1
                ? "1 report from a stopped or failed run. "
                : aggregate.stopped + " reports from stopped or failed runs. ")}
            {aggregate.partial > 0 &&
              "Incomplete reports use only provider costs."}
          </small>
          {previous && (
            <button
              className="outline"
              onClick={() => {
                range(previous.period);
                setStart(previous.start);
                setEnd(previous.end);
                remember(undefined);
                focusInspector();
              }}
            >
              Back to previous dates
            </button>
          )}
          <details
            className="usageInspector"
            ref={inspector}
            open={opened}
            onToggle={(e) => expand(e.currentTarget.open)}
          >
            <summary>
              Conversations{" "}
              <small>
                {opened
                  ? day(from) + (from === to ? "" : " - " + day(to))
                  : "Select a bar or expand to inspect usage"}
              </small>
            </summary>
            {opened && (
              <Breakdown
                key={JSON.stringify([
                  filter,
                  branch,
                  provider,
                  source,
                  selected,
                  from,
                  to,
                ])}
                rows={rows}
                names={filter ? names : displayNames}
                rates={rates}
                project={project}
                lookup={lookup}
                openChat={openChat}
              />
            )}
          </details>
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
                  {costText(s)}
                  {s.partial > 0 && " / Incomplete token counts"}
                </p>
                {key.endsWith(" / Unknown model") ? (
                  <small>
                    Model unavailable. Only reported costs are included.
                  </small>
                ) : (
                  <>
                    <small>
                      USD per million tokens. Current rates apply to complete
                      reports without a provider cost.{" "}
                      {s.write > 0 &&
                        "Use one rate for all cache writes. Leave it blank if unsure."}
                    </small>
                    <div className="usageFilters usageRates">
                      {(Object.keys(rateFields) as (keyof Rate)[])
                        .filter((k) => k !== "write" || s.write > 0)
                        .map((k) => (
                          <label key={k}>
                            {rateFields[k]}
                            <input
                              type="number"
                              step="any"
                              min={0}
                              placeholder="Unset"
                              value={rate[k] ?? ""}
                              onChange={(e) => {
                                const next = {
                                  ...rates,
                                  [key]: { ...rate, [k]: e.target.value },
                                };
                                localStorage.setItem(
                                  rateStore,
                                  JSON.stringify(next),
                                );
                                save(next);
                              }}
                            />
                          </label>
                        ))}
                    </div>
                  </>
                )}
                <details>
                  <summary>Latest report</summary>
                  <JsonTree value={values.at(-1)} />
                </details>
              </details>
            );
          })}
        </>
      )}

      <small>
        Only saved reports count. Stopped runs and provider-managed subagents
        may have no separate report. Shared history includes older synced
        reports without a confirmed device. Provider bills can differ.
      </small>
    </section>
  );
}

type Navigation = {
  project: string;
  chats: Chat[];
  workspaces: { path: string; branch?: string | null }[];
  openChat: (target: { root: string; thread: string }) => void;
};
const sourceName = {
  local: "This computer",
  runner: "Runner",
  shared: "Shared",
  private: "Private",
};
type Links = Pick<Navigation, "openChat" | "project"> & {
  lookup: ReturnType<typeof chatLookup>;
};
function Breakdown({
  rows,
  rates,
  names,
  ...nav
}: Links & { rows: Report[]; rates: Rates; names: Map<string, string> }) {
  const groups = useMemo(() => conversations(rows), [rows]);
  const [limit, more] = useState(8);
  return (
    <>
      {groups.slice(0, limit).map(({ key, records }) => (
        <ConversationRow
          key={key}
          records={records}
          rates={rates}
          projectName={names.get(records[0].project)}
          {...nav}
        />
      ))}
      {limit < groups.length && (
        <button onClick={() => more(limit + 8)}>
          Show more conversations ({groups.length - limit})
        </button>
      )}
    </>
  );
}
function ConversationRow({
  records,
  rates,
  projectName,
  project,
  lookup,
  openChat,
}: Links & { records: Report[]; rates: Rates; projectName?: string }) {
  const row = records[0];
  const [limit, more] = useState(12);
  const [open, setOpen] = useState(false);
  const summary = summarize(records, rates);
  const target = lookup(row);
  const agents = [...new Set(records.map((r) => r.key))];
  const sources = [...new Set(records.map((r) => sourceName[r.source]))].join(
    ", ",
  );
  return (
    <details
      className="usageConversation"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <span className="usageName">
          <strong>{row.title || "Conversation unavailable"}</strong>
          <small>
            {projectName} / {row.branch}
          </small>
          <small>
            {agents[0]}
            {agents.length > 1 && " + " + (agents.length - 1) + " more"} /{" "}
            {sources}
          </small>
        </span>
        <span className="usageCount">
          {summary.total.toLocaleString()} tokens
          <small>{costText(summary)}</small>
          <small>
            {day(dateKey(new Date(row.at)))} / {summary.count}{" "}
            {summary.count === 1 ? "report" : "reports"}
          </small>
        </span>
      </summary>
      {open && (
        <>
          <div className="usageOpen">
            {target ? (
              <button className="outline" onClick={() => openChat(target)}>
                Open chat
              </button>
            ) : (
              <small>
                {project !== row.project
                  ? "Open this project to visit its chats."
                  : "No matching chat in an available workspace."}
              </small>
            )}
            {summary.missing > 0 && <small>{summary.missing} unpriced</small>}
          </div>
          {records.slice(0, limit).map((r) => (
            <details key={r.id} className="usageReport">
              <summary>
                <span>
                  {r.key} / {sourceName[r.source]}
                  {r.specialist && " / Specialist"}
                  {r.stopped &&
                    " / " +
                      (r.stopped === "failed"
                        ? "Failed run"
                        : "Interrupted run")}
                  {r.incomplete && <small>Incomplete token counts</small>}
                  <small>
                    {new Date(r.at).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "medium",
                    })}
                  </small>
                </span>
                <span className="usageCount">
                  {costText(summarize([r], rates))}
                  <small>
                    <Counts records={[r.usage]} />
                  </small>
                </span>
              </summary>
              <JsonTree value={r.usage} />
            </details>
          ))}
          {limit < records.length && (
            <button onClick={() => more(limit + 12)}>
              Show more reports ({records.length - limit})
            </button>
          )}
        </>
      )}
    </details>
  );
}
