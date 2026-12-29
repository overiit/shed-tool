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
  const response = await request(
    url,
    body ? { method: "POST", body: JSON.stringify(body) } : { method: "GET" },
    config.key,
    signal,
    body && ["submit", "finish", "status", "next"].includes(action)
      ? 90000
      : 10000,
  );
  return response.json();
}

export function outputPath(input: string) {
  const parts = input.split(/[\\/]/);
  if (
    parts.some(
      (part) =>
        !part ||
        part.trim() !== part ||
        /[<>:"|?*\x00-\x1f]/.test(part) ||
        part.endsWith(".") ||
        /^(?:\.git|\.env|\.shed)(?:$|\.)/i.test(part) ||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part),
    )
  )
    throw Error("Use a relative build path, such as build/windows.");
  return parts.join("/");
}
