import { repositoryId } from "../sync/repository";
import { git } from "./native";

export type Result =
  | { url: string; problem?: never; choices?: never }
  | { url: null; problem: string; choices?: string[] };
export function accepts(result: Result, repo: string) {
  if (result.url !== null)
    return (
      result.url === repo ||
      (!!repo &&
        !!repositoryId(repo) &&
        repositoryId(result.url) === repositoryId(repo))
    );
  if (!result.choices) return false;
  return repo
    ? result.choices.some((item) => repositoryId(item) === repositoryId(repo))
    : !result.choices.length;
}

const active = new Map<string, Promise<Result>>();
const cache = new Map<string, Result>();
export function checkRemote(path: string, fresh = false) {
  const running = active.get(path);
  if (!fresh && running) return running;
  const saved = cache.get(path);
  if (!fresh && saved) return Promise.resolve(saved);
  cache.delete(path);
  const scan = Promise.resolve(running)
    .then(() => timedLookup(path))
    .then((value): Result => {
      if (value === "" || (typeof value === "string" && repositoryId(value)))
        return { url: value };
      if (value && typeof value === "object" && Array.isArray(value.choices)) {
        const choices = value.choices.filter(
          (item) => typeof item === "string" && repositoryId(item),
        );
        return {
          url: null,
          choices,
          problem: choices.length
            ? "Choose which address teammates should use."
            : "This Git address cannot be shared. You can still share tasks and chats.",
        };
      }
      return {
        url: null,
        problem:
          "Choose a default Git remote with an HTTPS or SSH address. Local paths are not shared.",
      };
    })
    .catch((error): Result => {
      const message = error instanceof Error ? error.message : String(error);
      const problem =
        message === "Git declined the folder ownership."
          ? "Git blocked this folder because it has a different owner. Check its ownership before sharing."
          : message === "Choose the repository root"
            ? "Choose the top folder of the project."
            : message === "Git address lookup timed out." ||
                message === "Git is still checking this folder."
              ? "The folder is slow to respond. Check the drive and try again."
              : "Check that Git is installed and the project folder is accessible.";
      return { url: null, problem };
    });
  active.set(path, scan);
  void scan.then((result) => {
    if (active.get(path) !== scan) return;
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
async function timedLookup(path: string) {
  let timer = 0;
  try {
    return await Promise.race([
      git<string | { choices: string[] } | null>(path, "remoteUrl"),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(Error("Git address lookup timed out.")),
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
  found: (path: string, result: Result) => void,
  signal: AbortSignal,
) {
  const remaining = Array.from(new Set(paths.filter(Boolean)));
  async function scan() {
    while (!signal.aborted && remaining.length) {
      const path = remaining.shift()!;
      const remote = await checkRemote(path);
      if (!signal.aborted) found(path, remote);
    }
  }
  for (let i = 0; i < 4; i++) void scan();
}
