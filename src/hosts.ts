import { get, update } from "idb-keyval";
import { projectUrl, type Config } from "../sync/client";

export type Host = Pick<Config, "key" | "nickname" | "url">;
const store = "shed.hosts.v1";
export const base = (url: string) => projectUrl(url, "");
export async function savedHosts() {
  return (await get<Host[]>(store)) || [];
}
export function remember(config: Config, replace = false) {
  const host = {
    url: base(config.url),
    nickname: config.nickname,
    key: config.key,
  };
  return update<Host[]>(store, (previous = []) =>
    !replace && previous.some((h) => h.url === host.url)
      ? previous
      : [host, ...previous.filter((h) => h.url !== host.url)],
  );
}
export function forgetHost(url: string) {
  return update<Host[]>(store, (prev = []) =>
    prev.filter((h) => h.url !== url),
  );
}

export function inviteLink(url: string, code: string) {
  return projectUrl(url) + "#invite=" + encodeURIComponent(code);
}

export function parseInvite(raw: string) {
  if (!raw.includes("#invite=")) return;
  const url = new URL(raw.trim());
  const code = /^#invite=([a-zA-Z0-9_-]{16,128})$/.exec(url.hash)?.[1];
  if (!code)
    throw Error("This invitation looks incomplete. Paste the entire link.");
  url.hash = "";
  return { url: projectUrl(url.href), code };
}
