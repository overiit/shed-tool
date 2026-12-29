import type { BuildCheck } from "./runner-check";
import {
  checkServer,
  endpoint,
  request,
  HttpError,
  type Config,
} from "./client";
import type { RunnerScope } from "./runner-scope";
export type Device = {
  id: string;
  name: string;
  platform: string;
  online: boolean;
  check?: BuildCheck;
  checkUntil?: number;
  approved: boolean;
  seen: number;
  actions: string[];
  busy?: boolean;
  builds?: string[];
  access: string;
  release?: string;
  protocol?: number;
  compatible?: boolean;
  limit?: RunnerScope;
  scope?: RunnerScope;
};
export type RunnerBuild = {
  id: string;
  name: string;
  revision: string;
  bytes: number;
  expires: number;
};
export type Snapshot = { head: string; tree: string; patch: string };
export type RunnerJob = Snapshot & {
  id: string;
  device: string;
  kind: "agent" | "action";
  request?: Record<string, unknown>;
  action?: string;
  expectsZip?: boolean;
};
export async function submitRunner(
  config: Pick<Config, "url" | "key">,
  job: RunnerJob,
  signal?: AbortSignal,
) {
  await checkServer(config.url, signal);
  try {
    await runnerCall(config, "submit", job, signal);
  } catch (e) {
    if (!(e instanceof HttpError) || e.code >= 500)
      await runnerCall(config, "cancel", { id: job.id }).catch(() => {});
    throw e;
  }
}
export async function runnerCall<T = any>(
  config: Pick<Config, "url" | "key">,
  action: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  if (["pair", "approve", "revoke"].includes(action))
    await checkServer(config.url, signal);
  const url =
    endpoint(config.url) + "/v1/runners" + (action ? "/" + action : "");
  const started = Date.now();
  const response = await request(
    url,
    body ? { method: "POST", body: JSON.stringify(body) } : { method: "GET" },
    config.key,
    signal,
    body && ["submit", "finish", "status", "next"].includes(action)
      ? 90000
      : 10000,
  );
  const result = await response.json();
  if (!action && Array.isArray(result))
    for (const d of result) {
      if (d?.check)
        d.checkUntil =
          started +
          (Number.isInteger(d.checkTTL)
            ? Math.min(20000, Math.max(0, d.checkTTL))
            : 0);
    }
  return result;
}

export function portablePath(input: string) {
  const parts = input.split(/[\\/]/);
  if (
    input.length > 1024 ||
    parts.some(
      (part) =>
        !part ||
        part.trim() !== part ||
        /[<>:"|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(part) ||
        part.endsWith(".") ||
        part.length > 255 ||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part),
    )
  )
    throw Error("Use a relative build path, such as build/windows.");
  return parts.join("/");
}
export function outputPath(input: string) {
  const path = portablePath(input);
  if (
    path
      .split("/")
      .some(
        (part) =>
          part.startsWith(".") ||
          /^(?:credentials?|secrets?)(?:$|\.(?:json|txt|env|ya?ml|ini|toml|xml|cfg|conf|properties|csv)$)|^(?:id_(?:rsa|dsa|ecdsa|ed25519)|service[-_]?account|private[-_]?key)(?:$|[._-])/i.test(
            part,
          ) ||
          /\.(?:pem|key|p12|pfx|jks|keystore|mobileprovision|ppk|kdbx)$/i.test(
            part,
          ),
      )
  )
    throw Error(
      "Remove hidden files, hidden folders and credentials from the build.",
    );
  return path;
}
