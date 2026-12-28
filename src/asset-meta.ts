import { useState, useEffect } from "react";
import type { Attachment } from "./media";

export type Details = { tags: string[]; attributes: Record<string, string> };
export const assetId = (a: Attachment) =>
  (a.file ? "import:" : "") + (a.source || a.name);
const storageKey = (scope: string) => "shed.metadata.1." + scope;

const clean = (x: unknown) =>
  typeof x === "string"
    ? x
        .replace(/[\x00-\x1f]/g, " ")
        .trim()
        .slice(0, 80)
    : "";
export function details(input: Partial<Details>): Details {
  const tags = Array.isArray(input.tags)
    ? input.tags
        .map(clean)
        .map((t) => t.toLowerCase())
        .filter(Boolean)
    : [];
  const attributes = Object.entries(input.attributes || {})
    .map(([k, v]) => [clean(k).toLowerCase(), clean(v)])
    .filter(([k, v]) => k && v);
  return {
    tags: [...new Set(tags)],
    attributes: Object.fromEntries(attributes),
  };
}
export function labels(d?: Details) {
  return d
    ? [...d.tags, ...Object.entries(d.attributes).map(([k, v]) => k + ": " + v)]
    : [];
}
function load(scope: string) {
  const map = new Map<string, Details>();
  try {
    for (const [id, d] of JSON.parse(
      localStorage.getItem(storageKey(scope)) || "[]",
    ))
      if (typeof id === "string" && d) map.set(id, details(d));
  } catch {}
  return map;
}
export function useMetadata(scope: string) {
  const [data, setData] = useState(() => load(scope));
  useEffect(() => {
    const refresh = () => setData(load(scope));
    refresh();
    const key = storageKey(scope);
    window.addEventListener(key, refresh);
    return () => window.removeEventListener(key, refresh);
  }, [scope]);
  function save(changes: Map<string, Details>, merge = false) {
    try {
      const latest = load(scope);
      for (const [key, value] of changes) {
        const prev = merge && latest.get(key);
        const next = prev
          ? details({
              tags: [...prev.tags, ...value.tags],
              attributes: { ...value.attributes, ...prev.attributes },
            })
          : details(value);
        if (labels(next).length) latest.set(key, next);
        else latest.delete(key);
      }
      const key = storageKey(scope);
      localStorage.setItem(key, JSON.stringify([...latest]));
      window.dispatchEvent(new Event(key));
      return true;
    } catch {
      return false;
    }
  }
  return { data, save };
}
