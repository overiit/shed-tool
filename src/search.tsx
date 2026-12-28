import { createContext, useState } from "react";
import { Plus, X } from "lucide-react";
export const defaults = {
  rules: [{ pattern: "\\.uid$", enabled: false }],
  groups: [
    { name: "Models", types: "glb gltf obj stl blend fbx" },
    { name: "Images", types: "png jpg jpeg webp gif bmp avif svg ico" },
    { name: "Sound", types: "mp3 wav flac m4a opus oga aac ogg weba" },
    { name: "Video", types: "mp4 webm mov avi mkv ogv m4v" },
  ],
};
export type Prefs = typeof defaults;
export const FilePrefs = createContext(defaults);
export function preferences(): Prefs {
  try {
    return (
      JSON.parse(localStorage.getItem("shed.files.1") || "null") || defaults
    );
  } catch {
    return defaults;
  }
}
export function visibleFile(path: string, p: Prefs) {
  return !p.rules.some(
    (r) => r.enabled && r.pattern && new RegExp(r.pattern, "i").test(path),
  );
}
export function fileGroup(name: string, p: Prefs) {
  return p.groups.find((g) =>
    g.types
      .toLowerCase()
      .split(/[\s,]+/)
      .some(
        (t) => t && name.toLowerCase().endsWith("." + t.replace(/^\./, "")),
      ),
  )?.name;
}
export function matchTerms(
  query: string,
  match: (term: string) => boolean | undefined,
) {
  return (query.toLowerCase().match(/-?(?:\w+:)?"[^"]*"|\S+/g) ?? []).every(
    (token) => {
      const exclude = token.startsWith("-") && token.length > 1;
      const term = exclude ? token.slice(1) : token;
      return Boolean(match(term)) !== exclude;
    },
  );
}
export function searchText(
  text: string,
  query: string,
  fields?: Record<string, string | undefined>,
) {
  const value = text.toLowerCase();
  return matchTerms(query, (term) => {
    const at = term.indexOf(":");
    if (at > 0 && fields && Object.hasOwn(fields, term.slice(0, at))) {
      const value = fields[term.slice(0, at)]?.toLowerCase() ?? "";
      const needle = term.slice(at + 1).replace(/^"([^"]*)"$/, "$1");
      return term.startsWith("ext:")
        ? value === needle.replace(/^\./, "")
        : value.includes(needle);
    }
    if (term.startsWith('"') && term.endsWith('"'))
      return value.includes(term.slice(1, -1));
    if (value.includes(term)) return true;
    const dot = term.indexOf(".");
    if (dot > 0) {
      const base = term.slice(0, dot),
        tail = term.slice(dot);
      return value.split(/[\s/\\]+/).some((part) => {
        const at = part.indexOf(base);
        return at >= 0 && part.includes(tail, at + base.length);
      });
    }
    return value.replace(/[^\p{L}\p{N}]/gu, "").includes(term);
  });
}
export function searchPath(path: string, query: string) {
  const name = path.split(/[\\/]/).pop() || path;
  return searchText(path, query, {
    path,
    name,
    ext: name.includes(".") ? name.split(".").pop() : "",
  });
}
export function FileSettings({
  shared,
  prefs,
  save,
}: {
  shared?: string;
  prefs: Prefs;
  save: (p: Prefs) => void;
}) {
  const [p, P] = useState(prefs);
  const [error, E] = useState(false);
  const valid = (r: string) => {
    try {
      new RegExp(r, "i");
      return true;
    } catch {
      return false;
    }
  };
  return (
    <div className="filePrefs">
      {shared && shared !== JSON.stringify(p) && (
        <button
          className="outline"
          onClick={() => {
            try {
              const next: Prefs = JSON.parse(shared);
              if (
                next.groups.length > 50 ||
                next.rules.length > 50 ||
                !next.groups.every(
                  (g) =>
                    typeof g.name === "string" && typeof g.types === "string",
                ) ||
                !next.rules.every(
                  (r) =>
                    typeof r.pattern === "string" &&
                    r.pattern.length < 256 &&
                    valid(r.pattern) &&
                    typeof r.enabled === "boolean",
                )
              )
                throw Error();
              P({
                groups: next.groups,
                rules: next.rules.map((r) => ({ ...r, enabled: false })),
              });
            } catch {
              E(true);
            }
          }}
        >
          Review project settings (rules start off)
        </button>
      )}
      {error && <p role="alert">Cannot read the shared asset preferences.</p>}
      <h3>Hidden paths</h3>
      <p>
        Case-insensitive regular expressions apply to Assets, @ references and
        the file picker. Git changes remain visible.
      </p>
      {p.rules.map(({ pattern, enabled }, i) => (
        <div key={i} className="row">
          <input
            aria-label={"Enable rule " + (i + 1)}
            type="checkbox"
            checked={enabled}
            onChange={() =>
              P({
                ...p,
                rules: p.rules.map((r, j) =>
                  i === j ? { ...r, enabled: !enabled } : r,
                ),
              })
            }
          />
          <input
            aria-label={"Pattern " + (i + 1)}
            aria-invalid={!valid(pattern)}
            value={pattern}
            placeholder="Regular expression"
            onChange={(e) =>
              P({
                ...p,
                rules: p.rules.map((r, j) =>
                  i === j ? { ...r, pattern: e.target.value } : r,
                ),
              })
            }
          />
          <button
            title="Delete rule"
            onClick={() =>
              P({ ...p, rules: p.rules.filter((_, j) => i !== j) })
            }
          >
            <X />
          </button>
        </div>
      ))}
      <button
        onClick={() =>
          P({ ...p, rules: [...p.rules, { pattern: "", enabled: true }] })
        }
      >
        <Plus />
        Add rule
      </button>
      <h3>Asset groups</h3>
      <p>
        Enter extensions separated by spaces. The first matching group wins.
        Other supported media stay under Other.
      </p>
      {p.groups.map(({ name, types }, i) => (
        <div key={i} className="row">
          <input
            aria-label={"Group " + (i + 1)}
            placeholder="Group"
            value={name}
            onChange={(e) =>
              P({
                ...p,
                groups: p.groups.map((g, j) =>
                  i === j ? { ...g, name: e.target.value } : g,
                ),
              })
            }
          />
          <input
            aria-label={"Extensions " + (i + 1)}
            value={types}
            placeholder="glb obj"
            onChange={(e) =>
              P({
                ...p,
                groups: p.groups.map((g, j) =>
                  i === j ? { ...g, types: e.target.value } : g,
                ),
              })
            }
          />
          <button
            title="Delete group"
            onClick={() =>
              P({ ...p, groups: p.groups.filter((_, j) => j !== i) })
            }
          >
            <X />
          </button>
        </div>
      ))}
      <button
        onClick={() =>
          P({ ...p, groups: [...p.groups, { name: "", types: "" }] })
        }
      >
        <Plus />
        Add group
      </button>
      {p.rules.some((r) => !valid(r.pattern)) && (
        <p role="alert">Fix the highlighted expression to save.</p>
      )}
      <footer className="row">
        <button onClick={() => P(defaults)}>Reset defaults</button>
        <div className="grow" />
        <button
          className="primary"
          disabled={
            p.rules.some((r) => !valid(r.pattern)) ||
            p.groups.some((g) => !g.name.trim() || !g.types.trim())
          }
          onClick={() => save(p)}
        >
          Save preferences
        </button>
      </footer>
    </div>
  );
}
