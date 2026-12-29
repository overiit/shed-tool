import { useSyncExternalStore } from "react";
import { projectUrl } from "../sync/client";

const store = "shed.server-names.v1";
let cache: string | null = null;
let names = new Map<string, string>();
function read() {
  try {
    const raw =
      typeof window === "undefined" ? null : window.localStorage.getItem(store);
    if (raw !== cache) {
      const next = new Map<string, string>();
      for (const row of JSON.parse(raw || "[]")) {
        if (
          Array.isArray(row) &&
          typeof row[0] === "string" &&
          typeof row[1] === "string" &&
          valid(row[1])
        )
          next.set(row[0], row[1]);
      }
      names = next;
      cache = raw;
    }
  } catch {
    if (cache !== null) {
      cache = null;
      names = new Map();
    }
  }
  return names;
}
function subscribe(fn: () => void) {
  window.addEventListener("storage", fn);
  window.addEventListener(store, fn);
  return () => {
    window.removeEventListener("storage", fn);
    window.removeEventListener(store, fn);
  };
}
export function useServerNames() {
  useSyncExternalStore(subscribe, read);
}
export function serverName(url: string) {
  const saved = read();
  if (!saved.size) return "";
  try {
    return saved.get(projectUrl(url, "")) || "";
  } catch {
    return "";
  }
}
function valid(value: string) {
  return (
    value.length <= 40 &&
    !/\p{Default_Ignorable_Code_Point}/u.test(value) &&
    !/\S{24}/.test(value) &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '&()-]*$/u.test(value)
  );
}
export function localName(value: string) {
  const name = value.normalize("NFC").trim().replace(/ +/g, " ");
  if (name && !valid(name))
    throw Error(
      "Choose a short name using words and spaces. Leave out links, keys and codes.",
    );
  return name;
}
export function saveServerName(url: string, value: string) {
  const id = projectUrl(url, "");
  const name = localName(value);
  const updated = new Map(read());
  if (name) {
    for (const [key, prior] of updated) {
      if (key !== id && name.toLowerCase() === prior.toLowerCase())
        throw Error("Another server already uses this name on this device.");
    }
    updated.set(id, name);
  } else if (!updated.delete(id)) return;
  try {
    if (updated.size)
      window.localStorage.setItem(store, JSON.stringify([...updated]));
    else window.localStorage.removeItem(store);
  } catch {
    throw Error("Could not save this name on your device.");
  }
  window.dispatchEvent(new Event(store));
}
