import { useEffect, useMemo, useState } from "react";
import type { Attachment } from "./media";
import { call } from "./native";

type Watch = {
  root: string;
  path: string;
  version?: string;
  listeners: Set<(version: string) => void>;
};
const active = new Map<string, Watch>();
let timer = 0,
  running = false;

function schedule(delay = 0) {
  clearTimeout(timer);
  if (active.size && !running) timer = window.setTimeout(update, delay);
}

async function update() {
  running = true;
  try {
    if (document.hidden) return;
    const groups = new Map<string, Watch[]>();
    for (const entry of active.values()) {
      if (!groups.has(entry.root)) groups.set(entry.root, []);
      groups.get(entry.root)!.push(entry);
    }
    for (const [root, group] of groups) {
      for (let pos = 0; pos < group.length; pos += 256) {
        const batch = group.slice(pos, pos + 256);
        const versions = await call<(string | null)[]>(
          "assets",
          root,
          "versions",
          { paths: batch.map((x) => x.path) },
        ).catch(() => []);
        batch.forEach((entry, index) => {
          const version = versions[index] ?? "unavailable";
          if (version === entry.version) return;
          entry.version = version;
          for (const listener of entry.listeners) listener(version);
        });
      }
    }
  } finally {
    running = false;
    schedule(
      !document.hidden && [...active.values()].some((entry) => !entry.version)
        ? 0
        : 2000,
    );
  }
}

export function workspace(url: string, path?: string) {
  if (
    !path ||
    !/^(?:https?:\/\/asset\.localhost|asset:\/\/localhost)\//i.test(url)
  )
    return;
  try {
    const full = decodeURIComponent(new URL(url).pathname.slice(1)).replaceAll(
      "\\",
      "/",
    );
    const suffix = "/" + path.replaceAll("\\", "/");
    if (full.endsWith(suffix)) return full.slice(0, -suffix.length);
  } catch {
    return;
  }
}

export function usePreview(item: Attachment) {
  const { url, source } = item;
  const root = useMemo(() => workspace(url, source), [url, source]);
  const [stamp, set] = useState<{ url: string; version: string }>();
  useEffect(() => {
    if (!root || !source) return;
    let entry = active.get(url);
    if (!entry) {
      entry = { root, path: source, listeners: new Set() };
      active.set(url, entry);
      schedule();
    }
    const change = (version: string) => set({ url, version });
    if (entry.version) change(entry.version);
    entry.listeners.add(change);
    return () => {
      entry.listeners.delete(change);
      if (!entry.listeners.size) active.delete(url);
      if (!active.size) clearTimeout(timer);
    };
  }, [url, root, source]);
  const version = stamp?.url === url ? stamp.version : undefined;
  return useMemo(
    () =>
      !root
        ? item
        : version
          ? { ...item, url: url + "?v=" + version }
          : undefined,
    [root, item, url, version],
  );
}
