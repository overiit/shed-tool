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
      </summary>
      <JsonTree value={report} />
    </details>
  );
}

export function UsageSummary({ messages }: { messages: Message[] }) {
  const groups = new Map<string, unknown[]>();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const e of m.events)
      if (e.usage) {
        const name =
          /^(Codex|Claude Code) usage$/i.exec(e.text)?.[1] || m.author;
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name)!.push(e.usage);
      }
  }
  return (
    <>
      <h3>Reported usage</h3>
      {groups.size ? (
        <small>
          Tokens across saved project conversations, including shared messages.
          Cached tokens are included in input.
        </small>
      ) : (
        <p>No usage reported in this project yet.</p>
      )}
      {[...groups].map(([author, records]) => (
        <section key={author}>
          <h4>
            {author} ({records.length}{" "}
            {records.length === 1 ? "response" : "responses"})
          </h4>
          <Counts records={records} />
          <details>
            <summary>Last report</summary>
            <JsonTree value={records.at(-1)} />
          </details>
        </section>
      ))}
    </>
  );
}
