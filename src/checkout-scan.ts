import { repositoryId } from "../sync/repository";
import { git } from "./native";

type Result = { url: string; problem?: never } | { url: null; problem: string };
const active = new Map<string, Promise<Result>>();
const cache = new Map<string, Result>();
function readRemote(path: string, fresh: boolean) {
  const running = active.get(path);
  if (running) return running;
  const saved = cache.get(path);
  if (!fresh && saved) return Promise.resolve(saved);
  cache.delete(path);
  const scan = git<string | null>(path, "remoteUrl")
    .then((value): Result =>
      value === "" || (typeof value === "string" && repositoryId(value))
        ? { url: value }
        : {
            url: null,
            problem:
              "Choose a default Git remote with an HTTPS or SSH address. Local paths are not shared.",
          },
    )
    .catch((): Result => ({
      url: null,
      problem:
        "Check that Git is installed and the project folder is accessible.",
    }));
  active.set(path, scan);
  void scan.then((result) => {
    active.delete(path);
    if (result.url !== null) {
      cache.set(path, result);
      window.setTimeout(() => {
        if (cache.get(path) === result) cache.delete(path);
      }, 4000);
    }
  });
  return scan;
}
export async function checkRemote(path: string, fresh = false) {
  let timer = 0;
  try {
    return await Promise.race([
      readRemote(path, fresh),
      new Promise<Result>((resolve) => {
        timer = window.setTimeout(
          () =>
            resolve({
              url: null,
              problem:
                "This folder is taking too long to open. Make sure the drive is connected.",
            }),
          6000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function scanCheckouts(
  paths: string[],
  found: (path: string, url: string | null, problem?: string) => void,
  signal: AbortSignal,
) {
  const remaining = Array.from(new Set(paths.filter(Boolean)));
  async function scan() {
    while (!signal.aborted && remaining.length) {
      const path = remaining.shift()!;
      const remote = await checkRemote(path);
      if (!signal.aborted) found(path, remote.url, remote.problem);
    }
  }
  for (let i = 0; i < 4; i++) void scan();
}
