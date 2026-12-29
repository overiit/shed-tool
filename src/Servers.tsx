import type { ProjectRef } from "./projects";
import { useEffect, useState } from "react";
import { get, update } from "idb-keyval";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Plus,
  RefreshCw,
  FolderOpen,
  Server,
  GitBranch,
  CloudUpload,
  ArrowRight,
} from "lucide-react";
import {
  directory,
  projects,
  projectUrl,
  type Config,
  type DirectoryProject,
} from "../sync/client";
import { remotePattern, repositoryId as identity } from "../sync/repository";
import { git, leaf } from "./native";
import { connectionError } from "./Team";
import type { Workspace } from "./session";
import { confirmAction } from "./confirm";

type Host = Pick<Config, "key" | "nickname" | "url">;
const store = "shed.hosts.v1";
const base = (url: string) => projectUrl(url, "");
export async function remember(config: Config, replace = false) {
  const host = {
    url: base(config.url),
    nickname: config.nickname,
    key: config.key,
  };
  await update<Host[]>(store, (previous = []) =>
    !replace && previous.some((h) => h.url === host.url)
      ? previous
      : [host, ...previous.filter((h) => h.url !== host.url)],
  );
}
export type LinkProject = (
  path: string,
  clone: string,
  config: Config,
  include: boolean,
) => Promise<void>;
export function Servers({
  ws,
  recent,
  link,
  manage,
}: {
  ws?: Workspace;
  recent: ProjectRef[];
  link: LinkProject;
  manage?: () => void;
}) {
  const [hosts, setHosts] = useState<Host[]>([]),
    [host, select] = useState<Host>(),
    [form, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [owner, isOwner] = useState(false),
    [emptyRoot, hideRoot] = useState<string>(),
    [loaded, ready] = useState(false),
    [pending, createdRow] = useState<DirectoryProject>(),
    [rows, list] = useState<DirectoryProject[]>([]),
    [url, address] = useState(""),
    [secret, key] = useState(""),
    [nick, nickname] = useState(ws?.p.config?.nickname || ""),
    [selected, pick] = useState<DirectoryProject>(),
    [path, folder] = useState(""),
    [clone, copy] = useState(false),
    [remotes, found] = useState<Record<string, string>>({}),
    [filter, search] = useState(""),
    [include, share] = useState(false),
    [creating, create] = useState(false),
    [name, rename] = useState(ws ? leaf(ws.key) : "");
  const config = ws?.p.config;
  const current = ws?.key || "";
  const skipped =
    ws?.p.entries.filter(
      (e) =>
        !e.deleted &&
        e.sharedProject &&
        ["task", "doc", "action"].includes(e.type),
    ).length || 0;
  const origin = remotes[current] || "";
  const matching = (repo: string) =>
    identity(repo)
      ? Object.keys(remotes).find(
          (k) => identity(remotes[k] || "") === identity(repo),
        )
      : undefined;
  const match = rows.find(
    (p) => identity(origin) && identity(p.repo) === identity(origin),
  );
  async function run(fn: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(await connectionError(e));
    } finally {
      wait(false);
    }
  }
  async function load(h: Host, save = false) {
    ready(false);
    const { projects: data, owner, emptyRoot } = await directory(h.url, h.key);
    isOwner(owner);
    hideRoot(emptyRoot);
    if (save) {
      await remember(h, true);
      setHosts((await get(store)) || []);
    }
    ready(true);
    createdRow(undefined);
    list(data);
    select(h);
    show(false);
    key("");
    pick(undefined);
    create(false);
    search("");
  }
  useEffect(() => {
    void run(async () => {
      const previous = await get<Host[]>(store);
      let saved = previous || [];
      if (config && !previous) {
        await remember(config);
        saved = (await get(store)) || [];
      }
      setHosts(saved);
      const first =
        saved.find((h) => config && h.url === base(config.url)) || saved[0];
      if (!first) {
        show(true);
        return;
      }
      select(first);
      await load(first);
    });
    const paths = Array.from(
      new Set([current, ...recent.map((p) => p.path)]),
    ).filter(Boolean);
    async function scan() {
      for (let i = 0; i < paths.length; i += 4) {
        const results = await Promise.all(
          paths
            .slice(i, i + 4)
            .map(async (p) => [
              p,
              await git<string>(p, "remoteUrl").catch(() => ""),
            ]),
        );
        found((previous) => ({ ...previous, ...Object.fromEntries(results) }));
      }
    }
    void scan();
  }, []);
  async function connect(
    row: DirectoryProject,
    local: string,
    checkout = "",
    created = false,
  ) {
    const target = projectUrl(host!.url, row.path);
    if (checkout && !remotePattern.test(checkout))
      throw Error("Unsupported Git remote. Open a local checkout instead.");
    if (!checkout) {
      const remote = await git<string | null>(local, "remoteUrl");
      if (
        !created &&
        (remote === null ||
          !row.repo ||
          !identity(remote) ||
          identity(remote) !== identity(row.repo)) &&
        !(await confirmAction(
          "The Git remote cannot be matched. Link this folder to " +
            row.name +
            " anyway?",
        ))
      )
        return;
    }
    try {
      await link(
        local,
        checkout,
        { ...host!, url: target, projectId: row.id },
        created && include,
      );
    } catch (e) {
      if (
        checkout &&
        (await git<string>(local, "remoteUrl").catch(() => null)) === checkout
      ) {
        copy(false);
        folder(local);
      }
      throw e;
    }
  }
  const add = () => {
    show(true);
    pick(undefined);
    create(false);
    address("");
    key("");
    nickname(host?.nickname || "");
    fail("");
  };
  const visible = rows.filter(
    (p) =>
      (p.id !== emptyRoot || config?.projectId === p.id) &&
      (p.name + " " + p.repo).toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <section className="serverDirectory">
      {hosts.length > 0 && (
        <div className="row">
          <Server />
          <select
            aria-label="Saved server"
            disabled={busy}
            className="grow"
            value={host?.url || ""}
            onChange={(e) => {
              const h = hosts.find((x) => x.url === e.target.value)!;
              select(h);
              list([]);
              pick(undefined);
              create(false);
              show(false);
              void run(() => load(h));
            }}
          >
            {hosts.map((h) => (
              <option key={h.url} value={h.url}>
                {h.url}
              </option>
            ))}
          </select>
          <button
            title="Refresh projects"
            disabled={busy || !host}
            onClick={() => run(() => load(host!))}
          >
            <RefreshCw />
          </button>
          <button disabled={busy} onClick={add}>
            <Plus /> Add server
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {busy && <small role="status">Connecting...</small>}
      {form ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(() =>
              load(
                { url: base(url), key: secret.trim(), nickname: nick.trim() },
                true,
              ),
            );
          }}
        >
          <h3>Add a sync server</h3>
          <p>
            Save a connection on this device. Choose which projects to link
            afterwards.
          </p>
          <label>
            Server address
            <input
              required
              type="url"
              placeholder="https://sync.example.org"
              value={url}
              onChange={(e) => address(e.target.value)}
            />
          </label>
          <div className="row">
            <label className="grow">
              API key
              <input
                required
                autoComplete="off"
                type="password"
                value={secret}
                onChange={(e) => key(e.target.value)}
              />
            </label>
            <label>
              Nickname
              <input
                maxLength={64}
                required
                value={nick}
                onChange={(e) => nickname(e.target.value)}
              />
            </label>
          </div>
          <div className="row">
            <button
              className="primary"
              disabled={busy || !secret.trim() || !nick.trim()}
            >
              Connect server
            </button>
            {host && (
              <button type="button" onClick={() => show(false)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      ) : creating ? (
        <>
          <h3>Share with server</h3>
          <label>
            Project name
            <input
              disabled={busy || !!pending}
              value={name}
              onChange={(e) => rename(e.target.value)}
              maxLength={96}
            />
          </label>
          <small>
            {origin || "No shareable remote. Teammates need a local copy."}
          </small>
          <label className="row">
            <input
              type="checkbox"
              checked={include}
              onChange={(e) => share(e.target.checked)}
            />
            Include existing tasks, docs and actions with their files
          </label>
          {skipped > 0 && (
            <small>
              {skipped} previously shared items stay with their original project
              and will not be copied.
            </small>
          )}
          <p>
            Server members see workspace names, future messages, files and
            project updates. Push code with Git. Uncommitted files stay local.
          </p>
          <div className="row">
            <button
              className="primary"
              disabled={busy || !name.trim()}
              onClick={() =>
                run(async () => {
                  if (pending) return connect(pending, current, "", true);
                  const fresh = await projects(host!.url, host!.key);
                  list(fresh);
                  const existing = fresh.find(
                    (p) => origin && identity(p.repo) === identity(origin),
                  );
                  if (existing) {
                    create(false);
                    pick(existing);
                    folder(current);
                    copy(false);
                    fail(
                      "This repository is already shared. Link the existing project.",
                    );
                    return;
                  }
                  const [row] = await projects(host!.url, host!.key, {
                    name: name.trim(),
                    repo: origin,
                  });
                  list([row, ...fresh]);
                  createdRow(row);
                  await connect(row, current, "", true);
                })
              }
            >
              {pending ? "Retry link" : "Share project"}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                createdRow(undefined);
                create(false);
              }}
            >
              Cancel
            </button>
          </div>
        </>
      ) : selected ? (
        <>
          <h3>{selected.name}</h3>
          <small>
            {selected.repo || "No remote. Choose a local copy of this project."}
          </small>
          <div className="seg row">
            <button
              aria-pressed={!clone}
              onClick={() => {
                copy(false);
                folder(matching(selected.repo) || current);
              }}
            >
              Use local folder
            </button>
            {selected.repo && (
              <button
                aria-pressed={clone}
                onClick={() => {
                  copy(true);
                  folder("");
                }}
              >
                Clone repository
              </button>
            )}
          </div>
          <label>
            {clone ? "New checkout path" : "Repository folder"}
            <div className="row">
              <input
                className="grow"
                aria-label="Local checkout"
                value={path}
                onChange={(e) => folder(e.target.value)}
              />
              <button
                title="Choose local folder"
                onClick={async () => {
                  const dir = await open({ directory: true });
                  if (dir)
                    folder(
                      clone
                        ? dir +
                            "/" +
                            (leaf(selected.repo)
                              .replace(/\.git$/, "")
                              .replace(/^\.+$/, "") || "checkout")
                        : dir,
                    );
                }}
              >
                <FolderOpen />
              </button>
            </div>
          </label>
          <p>
            Linking shares workspace names, new chats, attachments and project
            updates with all server members. Code travels through Git.
          </p>
          <div className="row">
            <button
              className="primary"
              disabled={busy || !path.trim()}
              onClick={() =>
                run(() =>
                  connect(selected, path.trim(), clone ? selected.repo : ""),
                )
              }
            >
              {clone ? "Clone and link" : "Link and open"}
            </button>
            <button disabled={busy} onClick={() => pick(undefined)}>
              Back
            </button>
          </div>
        </>
      ) : (
        host && (
          <>
            {ws && !config && (owner || match) && (
              <div className="serverShare row">
                <CloudUpload />
                <div className="grow">
                  <strong>{leaf(current)}</strong>
                  <small>
                    {match
                      ? "Matching repository on server"
                      : origin || "Local repository"}
                  </small>
                </div>
                <button
                  className="primary"
                  disabled={busy || !loaded || !(current in remotes)}
                  onClick={() =>
                    match
                      ? (pick(match), folder(current), copy(false))
                      : create(true)
                  }
                >
                  {match ? "Link project" : "Share with server"}
                </button>
              </div>
            )}
            <div className="row">
              <h3 className="grow">Server projects</h3>
              <input
                type="search"
                placeholder="Find a project"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            {!visible.length && !busy && (
              <p>
                {filter
                  ? "No matching projects."
                  : owner
                    ? "Open a repository to share it here."
                    : "No projects yet. Ask the owner to share one."}
              </p>
            )}
            {visible.map((row) => {
              const local = matching(row.repo);
              const linked =
                config?.projectId === row.id && base(config.url) === host.url;
              return (
                <button
                  key={row.id}
                  disabled={busy}
                  className="serverProject"
                  onClick={() => {
                    if (linked && manage) return manage();
                    pick(row);
                    folder(local || "");
                    copy(!local && !!row.repo);
                    fail("");
                  }}
                >
                  <GitBranch />
                  <span className="grow">
                    <strong>{row.name}</strong>
                    <small>{row.repo || "Local copies only"}</small>
                  </span>
                  <small>
                    {linked ? "Linked" : local ? "Local match" : "Add locally"}
                  </small>
                  <ArrowRight />
                </button>
              );
            })}
            <div className="row wrap">
              <small className="grow">
                {error ? "Saved server" : "Connected as " + host.nickname}
              </small>
              <button
                onClick={() => {
                  add();
                  address(host.url);
                }}
              >
                Edit connection
              </button>
              <button
                onClick={() =>
                  run(async () => {
                    if (
                      !(await confirmAction(
                        "Forget this saved connection? Linked projects keep their own connection until disconnected.",
                      ))
                    )
                      return;
                    await update<Host[]>(store, (prev = []) =>
                      prev.filter((h) => h.url !== host.url),
                    );
                    const next = hosts.filter((h) => h.url !== host.url);
                    setHosts(next);
                    select(next[0]);
                    list([]);
                    if (next.length) await load(next[0]);
                    else show(true);
                  })
                }
              >
                Forget server
              </button>
            </div>
          </>
        )
      )}
      {manage && (
        <button className="outline" onClick={manage}>
          {config
            ? "Manage project sync"
            : "Invitation code or advanced connection"}
        </button>
      )}
    </section>
  );
}
