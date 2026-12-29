import { get, update } from "idb-keyval";
import { HttpError, request, projectUrl, type Config } from "../sync/client";

export type Host = Pick<Config, "key" | "nickname" | "url">;
const store = "shed.hosts.v1";
export const base = (url: string) => projectUrl(url, "");
export async function savedHosts() {
  return (await get<Host[]>(store)) || [];
}
export function currentSignIn(hosts: Host[], expected: Host) {
  const match = hosts.find((h) => h.url === expected.url);
  if (
    !match ||
    match.key !== expected.key ||
    match.nickname !== expected.nickname
  )
    throw Error(
      "Your saved sign-in changed. Reopen Server projects and try again.",
    );
  return match;
}
export function remember(config: Config, replace: boolean | Host = false) {
  const host = {
    url: base(config.url),
    nickname: config.nickname,
    key: config.key,
  };
  return update<Host[]>(store, (previous = []) => {
    if (typeof replace === "object") currentSignIn(previous, replace);
    return !replace && previous.some((h) => h.url === host.url)
      ? previous
      : [host, ...previous.filter((h) => h.url !== host.url)];
  });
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
    /^\[::ffff:(?:7f[0-9a-f]{2}:[0-9a-f]+|0:0)\]$/.test(name) ||
    /^127\.\d+\.\d+\.\d+$/.test(name)
  );
}

export function privateAddress(url: string) {
  const host = new URL(url).hostname;
  return (
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|\[f(?:[cd]|e[89ab]))/.test(
      host,
    ) ||
    host.endsWith(".local") ||
    (!host.includes(".") && !host.includes(":") && !localAddress(url))
  );
}

export async function invitationAddress(
  current: string,
  publicUrl: string,
  signal?: AbortSignal,
  testHere = false,
) {
  const address = projectUrl(current);
  if (!publicUrl.trim()) {
    if (localAddress(address) && !testHere)
      throw Error(
        "Enter a reachable HTTPS address or choose Test on this computer.",
      );
    return address;
  }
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
  async function check(url: string, label: string) {
    try {
      return await instance(url);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof HttpError && [401, 403, 404].includes(error.code))
        throw Error(
          "Update Shed Sync or check access to the " +
            label +
            " to verify this link.",
        );
      throw Error(
        "Cannot reach the " + label + ". Check the connection and HTTPS proxy.",
      );
    }
  }
  const [a, b] = await Promise.all([
    check(address, "connected server"),
    check(target, "invitation address"),
  ]);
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
