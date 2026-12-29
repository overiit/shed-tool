import { useEffect, useState } from "react";
import { Server } from "lucide-react";
import { directory, type DirectoryProject } from "../sync/client";
import { matchingFolders } from "../sync/repository";
import { savedHosts } from "./hosts";
import { serverName } from "./server-labels";
import { git } from "./native";
import { projectLabel, type ProjectRef } from "./projects";
import { searchText } from "./search";

export type Destination = {
  server: string;
  projectId: string;
  folder?: string;
  repo: string;
  download: boolean;
  incomplete: boolean;
};
type Result = {
  server: string;
  rows: DirectoryProject[];
  unavailable?: boolean;
};

const scans = new Map<string, Promise<string | null>>();
function readRemote(path: string) {
  const active = scans.get(path);
  if (active) return active;
  const scan = git<string | null>(path, "remoteUrl").catch(() => null);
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

export function scanCheckouts(
  paths: string[],
  found: (path: string, url: string | null) => void,
  signal: AbortSignal,
) {
  const remaining = Array.from(new Set(paths.filter(Boolean)));
  async function scan() {
    while (!signal.aborted && remaining.length) {
      const path = remaining.shift()!;
      let timer = 0;
      const remote = await Promise.race([
        readRemote(path),
        new Promise<null>((resolve) => {
          timer = window.setTimeout(() => resolve(null), 6000);
        }),
      ]);
      clearTimeout(timer);
      if (!signal.aborted) found(path, remote);
    }
  }
  for (let i = 0; i < 4; i++) void scan();
}

export function AvailableProjects({
  items,
  query,
  open,
  empty,
}: {
  items: ProjectRef[];
  query: string;
  open: (choice: Destination) => void;
  empty: boolean;
}) {
  const [results, set] = useState<Result[]>([]);
  const [limits, more] = useState<Record<string, number>>({});
  const [busy, wait] = useState(true);
  const [failed, fail] = useState(false);
  const [remotes, found] = useState<Record<string, string>>({});
  const [incomplete, missingFolder] = useState(false);
  const [attempt, retry] = useState(0);
  const folders = [...new Set(items.map((p) => p.path).filter(Boolean))];
  const scope = JSON.stringify(
    items.map((ref) => [ref.path, ref.server, ref.projectId]),
  );
  useEffect(() => {
    set([]);
    wait(true);
    fail(false);
    missingFolder(false);
    found({});
    const controller = new AbortController();
    const { signal } = controller;
    async function check() {
      const servers = await savedHosts();
      let scanned = false;
      const remaining = servers.slice();
      async function read() {
        while (!signal.aborted && remaining.length) {
          const { url: server, key } = remaining.shift()!;
          let result: Result;
          try {
            const { projects, emptyRoot } = await directory(
              server,
              key,
              signal,
            );
            result = {
              server,
              rows: projects.filter((row) => row.id !== emptyRoot),
            };
            if (
              !scanned &&
              result.rows.some(
                (row) =>
                  row.repo &&
                  !items.some(
                    (ref) => ref.server === server && ref.projectId === row.id,
                  ),
              )
            ) {
              scanned = true;
              scanCheckouts(
                folders,
                (path, url) => {
                  if (url === null) missingFolder(true);
                  found((prev) => ({ ...prev, [path]: url || "" }));
                },
                signal,
              );
            }
          } catch {
            result = { server, rows: [], unavailable: true };
          }
          if (!signal.aborted) set((prev) => [...prev, result]);
        }
      }
      await Promise.all([read(), read(), read()]);
    }
    void check()
      .catch(() => {
        if (!signal.aborted) fail(true);
      })
      .finally(() => {
        if (!signal.aborted) wait(false);
      });
    return () => controller.abort();
  }, [attempt, scope]);
  const checking = folders.some((path) => !Object.hasOwn(remotes, path));
  const linked = new Set(
    items.map((item) => item.server + "#" + item.projectId),
  );
  const groups = results
    .map(({ server, rows }) => {
      const label = projectLabel({ server, id: "", path: "" });
      const name = serverName(server) || label;
      const matches = rows.filter(
        (row) =>
          !linked.has(server + "#" + row.id) &&
          searchText([label, row.name, row.repo].join(" "), query),
      );
      return { server, name, label, matches };
    })
    .filter((g) => g.matches.length);
  const missing = failed || results.some((r) => r.unavailable);
  return (
    <>
      {groups.map(({ server, name, label, matches }) => (
        <section className="availableProjects" key={server}>
          <div className="profileHeading" title={label}>
            Available on {name}
          </div>
          {matches.slice(0, limits[server] || 8).map((row) => {
            const local = matchingFolders(row.repo, folders, remotes);
            const folder = local.length === 1 ? local[0] : undefined;
            const pending = !!row.repo && checking;
            const download = !pending && !!row.repo && !local.length;
            const action = pending
              ? "Checking folders..."
              : folder
                ? "Link folder"
                : download
                  ? incomplete
                    ? "Choose copy"
                    : "Download"
                  : row.repo
                    ? "Choose folder"
                    : "Add";
            return (
              <button
                key={row.id}
                type="button"
                data-project
                disabled={pending}
                title={row.name + " / " + label}
                onClick={() =>
                  open({
                    server,
                    projectId: row.id,
                    repo: row.repo,
                    folder,
                    download,
                    incomplete,
                  })
                }
              >
                <Server />
                <span className="grow">
                  <strong>{row.name}</strong>
                  <small>
                    {folder ||
                      (local.length > 1
                        ? local.length + " matching folders"
                        : incomplete && row.repo
                          ? "Some folders could not be checked"
                          : row.repo || "No Git remote")}
                  </small>
                </span>
                <small>{action}</small>
              </button>
            );
          })}
          {matches.length > (limits[server] || 8) && (
            <button
              onClick={() =>
                more((prev) => ({
                  ...prev,
                  [server]: (prev[server] || 8) + 20,
                }))
              }
            >
              Show more ({matches.length - (limits[server] || 8)})
            </button>
          )}
        </section>
      ))}
      {empty && !groups.length && !busy && !missing && (
        <p>No matching projects.</p>
      )}
      {busy && <p role="status">Checking servers...</p>}
      {missing && (
        <>
          <p>
            {results
              .filter((r) => r.unavailable)
              .map((r) => serverName(r.server) || new URL(r.server).host)
              .join(", ") || "Saved servers"}{" "}
            unavailable
          </p>
          <button disabled={busy} onClick={() => retry((i) => i + 1)}>
            Retry servers
          </button>
        </>
      )}
    </>
  );
}
