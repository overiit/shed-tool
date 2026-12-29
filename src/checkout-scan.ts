import { repositoryId } from "../sync/repository";
import { git } from "./native";

const scans = new Map<string, Promise<string | null>>();
function readRemote(path: string, fresh: boolean) {
  const active = scans.get(path);
  if (!fresh && active) return active;
  const scan = git<string | null>(path, "remoteUrl")
    .then((value) =>
      value === "" || (typeof value === "string" && repositoryId(value))
        ? value
        : null,
    )
    .catch(() => null);
  scans.set(path, scan);
  const clear = () => {
    if (scans.get(path) === scan) scans.delete(path);
  };
  const timer = window.setTimeout(clear, 30000);
  void scan.then(() => {
    window.clearTimeout(timer);
    window.setTimeout(clear, 4000);
  });
  return scan;
}

export async function checkRemote(path: string, fresh = false) {
  let timer = 0;
  try {
    return await Promise.race([
      readRemote(path, fresh),
      new Promise<null>((resolve) => {
        timer = window.setTimeout(() => resolve(null), 6000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function scanCheckouts(
  paths: string[],
  found: (path: string, url: string | null) => void,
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
