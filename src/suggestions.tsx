import { useState } from "react";
import { type Chat } from "./state";
type Field =
  | { label: string; min: number; max: number; value: number }
  | { label: string; options: string[]; value: string };
export function readFields(line: string): Field[] {
  try {
    const fields = JSON.parse(line);
    if (!Array.isArray(fields) || !fields.length || fields.length > 8)
      return [];
    for (const f of fields) {
      if (typeof f.label !== "string" || !f.label.trim() || f.label.length > 70)
        return [];
      if (Array.isArray(f.options)) {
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
function Form({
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
            ) : (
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
            )}
          </label>
        );
      })}
      <button className="outline">Add choices to chat</button>
    </form>
  );
}
export function Suggestions({
  text,
  chat,
  save,
  review,
}: {
  text: string;
  chat: Chat;
  save: () => void;
  review: (label: string, cmd: string) => void;
}) {
  return (
    <>
      {text.split("\n").map((line, i) => {
        if (line.startsWith("SHED_CONTROLS:"))
          return (
            <Form
              key={line + i}
              initial={readFields(line.slice(14))}
              apply={(value) => {
                chat.draft = [chat.draft, value].filter(Boolean).join("\n");
                save();
              }}
            />
          );
        if (line.startsWith("SHED_ACTION:") && line.includes("|")) {
          const [name, ...args] = line.slice(12).split("|");
          return (
            <button
              key={i}
              className="outline"
              onClick={() => review(name.trim(), args.join("|").trim())}
            >
              Review action: {name}
            </button>
          );
        }
      })}
    </>
  );
}
