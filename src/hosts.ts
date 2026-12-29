import { get, update } from "idb-keyval";
import { request, projectUrl, type Config } from "../sync/client";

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

export function localAddress(url: string) {
  const name = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  return (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name === "[::1]" ||
    name === "0.0.0.0" ||
    name === "[::]" ||
    /^127\.\d+\.\d+\.\d+$/.test(name)
  );
}

export async function invitationAddress(
  current: string,
  publicUrl: string,
  signal?: AbortSignal,
) {
  const address = projectUrl(current);
  if (!publicUrl.trim()) return address;
  let target: string;
  try {
    const host = projectUrl(publicUrl);
    if (
      !host.startsWith("https://") ||
      localAddress(host) ||
      host !== base(host)
    )
      throw Error();
    const scope = address.slice(base(address).length);
    target = projectUrl(host, scope);
  } catch {
    throw Error(
      "Enter the HTTPS address of this server, without a project path, key or invitation code.",
    );
  }
  async function instance(url: string) {
    const response = await request(
      url + "/v1/instance",
      {},
      undefined,
      signal,
      8000,
    );
    const data = await response.json();
    if (
      typeof data?.instance !== "string" ||
      !/^[a-f0-9-]{36}$/.test(data.instance)
    )
      throw Error();
    return data.instance as string;
  }
  const [a, b] = await Promise.all([instance(address), instance(target)]).catch(
    () => {
      throw Error(
        "Cannot verify the address. Check the domain and HTTPS proxy, and update Shed Sync if needed.",
      );
    },
  );
  if (a !== b)
    throw Error(
      "That address reaches a different Shed server. No invitation was created.",
    );
  return target;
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
