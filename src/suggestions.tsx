import { useMemo, useState } from "react";
import { type Chat, type Message } from "./state";
import { GitBranch, Terminal, ChevronRight } from "lucide-react";
type Field =
  | { label: string; min: number; max: number; value: number }
  | { label: string; type: "color" | "text"; value: string }
  | { label: string; type: "toggle"; value: boolean }
  | { label: string; options: string[]; value: string };
export function readFields(line: string): Field[] {
  try {
    const fields = JSON.parse(line);
    if (!Array.isArray(fields) || !fields.length || fields.length > 8)
      return [];
    for (const f of fields) {
      if (typeof f.label !== "string" || !f.label.trim() || f.label.length > 70)
        return [];
      if (
        "type" in f &&
        !("options" in f) &&
        !("min" in f) &&
        ["color", "text", "toggle"].includes(f.type)
      ) {
        if (
          f.type === "toggle"
            ? typeof f.value !== "boolean"
            : typeof f.value !== "string" ||
              f.value.length > 240 ||
              (f.type === "color" && !/^#[a-f0-9]{6}$/i.test(f.value))
        )
          return [];
      } else if (Array.isArray(f.options)) {
        if (
          f.options.length > 20 ||
          !f.options.includes(f.value) ||
          !f.options.every(
            (s: unknown) => typeof s === "string" && s.length <= 100,
          )
        )
          return [];
      } else if (
        "options" in f ||
        ![f.min, f.max, f.value].every(Number.isFinite) ||
        f.min >= f.max ||
        f.value < f.min ||
        f.value > f.max ||
        f.max - f.min > 1e6
      )
        return [];
    }
    return fields;
  } catch {
    return [];
  }
}
export function Form({
  initial,
  apply,
}: {
  initial: Field[];
  apply: (text: string) => void;
}) {
  const [fields, F] = useState(initial);
  if (!fields.length) return null;
  return (
    <form
      className="agentControls"
      onSubmit={(e) => {
        e.preventDefault();
        apply(fields.map((f) => f.label + " = " + f.value).join("\n"));
      }}
    >
      {fields.map((f, i) => {
        const set = (next: Field) =>
          F(fields.map((row, n) => (n === i ? next : row)));
        return (
          <label className="row" key={i}>
            {f.label}
            {"options" in f ? (
              <select
                value={f.value}
                onChange={(e) => set({ ...f, value: e.target.value })}
              >
                {f.options.map((o, n) => (
                  <option key={n}>{o}</option>
                ))}
              </select>
            ) : "min" in f ? (
              <>
                <input
                  className="grow"
                  type="range"
                  min={f.min}
                  max={f.max}
                  step="any"
                  value={f.value}
                  onChange={(e) =>
                    set({
                      ...f,
                      value: Number(Number(e.target.value).toPrecision(4)),
                    })
                  }
                />
                <output>{f.value}</output>
              </>
            ) : f.type === "toggle" ? (
              <input
                type="checkbox"
                checked={f.value}
                onChange={(e) => set({ ...f, value: e.target.checked })}
              />
            ) : (
              <input
                type={f.type}
                maxLength={240}
                value={f.value}
                onChange={(e) => set({ ...f, value: e.target.value })}
              />
            )}
          </label>
        );
      })}
      <button className="outline">Add choices to chat</button>
    </form>
  );
}
type Option = { label: string; prompt: string };
export function splitResponse(text: string) {
  const body: string[] = [],
    controls: string[] = [],
    workspaces: Option[] = [],
    runners: Option[] = [],
    actions: Option[] = [];
  let next = "",
    fence = "";
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (marker || fence) {
      if (!fence) fence = marker!;
      else if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      body.push(line);
      continue;
    }
    const directive = line.match(
      /^SHED_(NEXT|CONTROLS|WORKSPACE|RUN|ACTION):\s*(.+)$/,
    );
    if (directive) {
      const [, type, content] = directive;
      const value = content.trim();
      if (type === "NEXT" && value && value.length <= 320) {
        next = value;
        continue;
      }
      if (type === "CONTROLS" && readFields(value).length) {
        controls.push(value);
        continue;
      }
      const separator = value.indexOf("|");
      if (
        (type === "RUN" || type === "WORKSPACE" || type === "ACTION") &&
        separator > 0
      ) {
        const label = value.slice(0, separator).trim(),
          prompt = value.slice(separator + 1).trim();
        if (label && prompt && label.length <= 100 && prompt.length <= 4000) {
          (type === "RUN"
            ? runners
            : type === "ACTION"
              ? actions
              : workspaces
          ).push({ label, prompt });
          continue;
        }
      }
    }
    body.push(line);
  }
  return {
    body: body.join("\n"),
    next,
    controls,
    workspaces,
    actions,
    runners,
  };
}
const hints = new WeakMap<Message, { text: string; hint: string }>();
export function nextSuggestion(messages: Message[], thread: string) {
  const m = messages.findLast(
    (x) => x.thread === thread && !x.parent && x.role !== "comment",
  );
  if (m?.role !== "assistant" || m.state !== "done") return;
  let cached = hints.get(m);
  if (cached?.text !== m.text) {
    cached = { text: m.text, hint: splitResponse(m.text).next };
    hints.set(m, cached);
  }
  return cached.hint || undefined;
}

function Workspaces({
  options,
  open,
  apply,
}: {
  options: Option[];
  open: (prompt: string) => void;
  apply: (prompt: string) => void;
}) {
  const [picked, select] = useState<number[]>([]);
  const text = options
    .filter((_, i) => picked.includes(i))
    .map((o) => o.prompt)
    .join("\n\n");
  return (
    <section className="replyOptions">
      <strong>Possible next steps</strong>
      {options.map((o, i) => (
        <label key={i}>
          <input
            type="checkbox"
            checked={picked.includes(i)}
            onChange={(e) =>
              select(
                e.target.checked
                  ? [...picked, i]
                  : picked.filter((k) => k !== i),
              )
            }
          />
          <span>
            <strong>{o.label}</strong>
            <small>{o.prompt}</small>
          </span>
        </label>
      ))}
      <div className="row wrap">
        <button
          disabled={!text}
          className="outline"
          onClick={() => apply(text)}
        >
          Add to chat
        </button>
        <button disabled={!text} className="primary" onClick={() => open(text)}>
          <GitBranch />
          Plan in new workspace
        </button>
      </div>
    </section>
  );
}
export function Suggestions({
  text,
  chat,
  save,
  review,
  suggestWorkspace,
  runDevice,
}: {
  text: string;
  chat: Chat;
  save: () => void;
  review: (label: string, cmd: string) => void;
  runDevice?: (name: string, action: string) => void;
  suggestWorkspace?: (prompt: string) => void;
}) {
  const { controls, actions, workspaces, runners } = useMemo(
    () => splitResponse(text),
    [text],
  );
  const apply = (value: string) => {
    chat.draft = [chat.draft, value].filter(Boolean).join("\n");
    save();
  };
  return (
    <>
      {controls.map((line, i) => (
        <Form key={i} initial={readFields(line)} apply={apply} />
      ))}
      {runDevice &&
        runners.map(({ label, prompt }, i) => (
          <button
            className="outline"
            key={i}
            onClick={() => runDevice(label, prompt)}
          >
            Review {prompt} on {label}
          </button>
        ))}
      {!!actions.length && !chat.privateChat && (
        <section className="proposals" aria-label="Suggested project actions">
          <header>
            <Terminal />
            <strong>Suggested actions</strong>
            <small>Review before running</small>
          </header>
          {actions.map(({ label, prompt }, i) => (
            <button
              key={i}
              aria-label={"Review action: " + label}
              onClick={() => review(label, prompt)}
            >
              <span>
                <strong>{label}</strong>
                <code title={prompt}>{prompt}</code>
              </span>
              <b>
                Review <ChevronRight />
              </b>
            </button>
          ))}
        </section>
      )}
      {!!workspaces.length && suggestWorkspace && (
        <Workspaces
          options={workspaces}
          open={suggestWorkspace}
          apply={apply}
        />
      )}
    </>
  );
}
