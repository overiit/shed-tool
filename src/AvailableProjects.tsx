import { useEffect, useState } from "react";
import { Server } from "lucide-react";
import {
  directory,
  GatewayError,
  HttpError,
  ProtocolError,
  type DirectoryProject,
} from "../sync/client";
import { matchingFolders, type CheckoutAddresses } from "../sync/repository";
import { savedHosts } from "./hosts";
import { serverName } from "./server-labels";
import { scanCheckouts } from "./checkout-scan";
import { projectLabel, type ProjectRef } from "./projects";
import { searchText } from "./search";

export type Destination =
  | { server: string; repair: true; incomplete?: never }
  | {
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
  problem?: ReturnType<typeof directoryIssue>;
};

function directoryIssue(error: unknown) {
  if (error instanceof GatewayError)
    return "proxy unavailable. Check access with the owner.";
  if (error instanceof ProtocolError)
    return "could not verify Shed. Check the address and version.";
  if (error instanceof HttpError) {
    if (error.code === 401) return "rejected";
    if (error.code === 403) return "access denied. Ask the owner for access.";
    if (error.code === 429) return "too many requests. Retry later.";
  }
  if (
    error instanceof SyntaxError ||
    (error instanceof Error && error.message === "Invalid project directory.")
  )
    return "invalid project list. Check the server version.";
  return "unavailable";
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
  const [remotes, found] = useState<CheckoutAddresses>({});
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
                (path, { url, choices }) => {
                  if (url === null && !choices) missingFolder(true);
                  found((prev) => ({ ...prev, [path]: choices || url }));
                },
                signal,
              );
            }
          } catch (error) {
            result = { server, rows: [], problem: directoryIssue(error) };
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
  const missing = failed || results.some((r) => r.problem);
  return (
    <>
      {groups.map(({ server, name, label, matches }) => (
        <section className="availableProjects" key={server}>
          <div className="profileHeading" title={label}>
            Available on {name}
          </div>
          {matches.slice(0, limits[server] || 8).map((row) => {
            const local = matchingFolders(row.repo, folders, remotes);
            const folder =
              local.length === 1 && !checking ? local[0] : undefined;
            const pending = !!row.repo && checking && !local.length;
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
      {results.map(({ server, problem }) => {
        if (!problem) return null;
        const name =
          serverName(server) || projectLabel({ server, id: "", path: "" });
        return problem === "rejected" ? (
          <section className="availableProjects" key={server}>
            <button
              title={server}
              onClick={() => open({ server, repair: true })}
            >
              <Server />
              <span className="grow">
                <strong>{name}</strong>
                <small>Sign-in rejected</small>
              </span>
              <small>Sign in again</small>
            </button>
          </section>
        ) : (
          <p key={server} title={server}>
            {name} {problem}
          </p>
        );
      })}
      {failed && <p>Cannot read saved servers on this device.</p>}
      {(failed ||
        results.some((r) => r.problem && r.problem !== "rejected")) && (
        <button disabled={busy} onClick={() => retry((i) => i + 1)}>
          Retry servers
        </button>
      )}
    </>
  );
}
