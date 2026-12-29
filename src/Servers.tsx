import type { ProjectRef } from "./projects";
import { useEffect, useState } from "react";
import { savedHosts, forgetHost, remember, base, type Host } from "./hosts";
import { ProjectLocations } from "./ProjectLocations";
import { ConnectServer } from "./ConnectServer";
import { open } from "@tauri-apps/plugin-dialog";
import {
  LaptopMinimal,
  RefreshCw,
  FolderOpen,
  Settings2,
  GitBranch,
  CloudUpload,
  ArrowRight,
} from "lucide-react";
import {
  directory,
  HttpError,
  projects,
  projectUrl,
  type Config,
  type DirectoryProject,
} from "../sync/client";
import { remotePattern, repositoryId as identity } from "../sync/repository";
import { git, leaf, slug } from "./native";
import { description, installCopy, publishedCopy } from "./ProjectCopy";
import type { ProjectCopy } from "../sync/protocol";
import { connectionError } from "./Team";
import type { Workspace } from "./session";
import { confirmAction } from "./confirm";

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
  invite,
  openProject,
}: {
  ws?: Workspace;
  recent: ProjectRef[];
  link: LinkProject;
  manage?: () => void;
  invite?: () => void;
  openProject: (id: string) => Promise<void>;
}) {
  const [hosts, setHosts] = useState<Host[]>([]),
    [host, select] = useState<Host>(),
    [localMode, localOnly] = useState(false),
    [form, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [owner, isOwner] = useState(false),
    [emptyRoot, hideRoot] = useState<string>(),
    [loaded, ready] = useState(false),
    [pending, createdRow] = useState<DirectoryProject>(),
    [rows, list] = useState<DirectoryProject[]>([]),
    [url, address] = useState(""),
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
  const [available, setAvailable] = useState<ProjectCopy | null>();
  const [problem, setProblem] = useState("");
  const [transfer, setTransfer] = useState<{
    label: string;
    controller?: AbortController;
  }>();
  const active = transfer?.controller;
  useEffect(() => () => active?.abort(), [active]);
  useEffect(() => {
    setAvailable(undefined);
    setProblem("");
    if (!host || !selected || selected.repo) return;
    const controller = new AbortController();
    publishedCopy(host, selected.id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setAvailable(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setProblem(
            e instanceof HttpError && e.code === 404
              ? "Update the server to download copies, or ask the owner for a trusted checkout."
              : "Could not check for a download. Reopen this project to retry or ask the owner for a trusted copy.",
          );
        }
      });
    return () => controller.abort();
  }, [selected, host]);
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
  async function run(fn: () => Promise<unknown>) {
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
      setHosts(await savedHosts());
    }
    ready(true);
    createdRow(undefined);
    list(data);
    select(h);
    show(false);
    pick(undefined);
    create(false);
    search("");
    return data;
  }
  useEffect(() => {
    void run(async () => {
      let saved = await savedHosts();
      if (config && !saved.length) {
        await remember(config);
        saved = await savedHosts();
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
    let stopped = false;
    async function scan() {
      while (!stopped && paths.length) {
        const p = paths.shift()!;
        let timer = 0;
        const remote = await Promise.race([
          git<string>(p, "remoteUrl").catch(() => ""),
          new Promise<string>((resolve) => {
            timer = window.setTimeout(() => resolve(""), 6000);
          }),
        ]);
        clearTimeout(timer);
        if (!stopped) found((prev) => ({ ...prev, [p]: remote }));
      }
    }
    for (let i = 0; i < 4; i++) void scan();
    return () => {
      stopped = true;
    };
  }, []);
  async function connect(
    row: DirectoryProject,
    local: string,
    checkout = "",
    created = false,
    download?: ProjectCopy,
  ) {
    const target = projectUrl(host!.url, row.path);
    if (checkout && !remotePattern.test(checkout))
      throw Error("Unsupported Git remote. Open a local checkout instead.");
    if (download) {
      try {
        if (
          !(await installCopy(
            { ...host!, url: target },
            row,
            download,
            local,
            setTransfer,
          ))
        )
          return;
      } finally {
        setTransfer(undefined);
      }
    } else if (!checkout) {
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
        !download &&
          include &&
          (created || (!checkout && current === local && !config)),
      );
    } catch (e) {
      if (
        download ||
        (checkout &&
          (await git<string>(local, "remoteUrl").catch(() => null)) ===
            checkout)
      ) {
        copy(false);
        folder(local);
      }
      throw e;
    }
  }
  const add = () => {
    localOnly(false);
    show(true);
    pick(undefined);
    create(false);
    address("");
    fail("");
  };
  const localProjects = recent.filter((p) => !p.server);
  const copyChoice = (
    <label className="row">
      <input
        type="checkbox"
        checked={include}
        onChange={(e) => share(e.target.checked)}
      />
      Include existing tasks, docs and actions with their files
    </label>
  );
  const visible = rows.filter(
    (p) =>
      (p.id !== emptyRoot || config?.projectId === p.id) &&
      (p.name + " " + p.repo).toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <section className="projectBrowser">
      <ProjectLocations
        hosts={hosts}
        active={localMode ? "" : form ? undefined : host?.url}
        busy={busy}
        add={add}
        select={(h) => {
          localOnly(!h);
          pick(undefined);
          create(false);
          show(false);
          fail("");
          search("");
          if (h) {
            select(h);
            list([]);
            void run(() => load(h));
          }
        }}
      />
      <section className="serverDirectory">
        {error && <p role="alert">{error}</p>}
        {busy && (
          <small className="progressNotice" role="status">
            {transfer?.label || "Connecting..."}
            {active && (
              <button type="button" onClick={() => active.abort()}>
                Cancel download
              </button>
            )}
          </small>
        )}
        {localMode ? (
          <>
            <h3>This computer</h3>
            <p>
              Local chats and tasks stay on this device. Choose a server to
              share the open project.
            </p>
            {localProjects.map((p) => (
              <button
                className="serverProject"
                disabled={busy}
                key={p.id}
                onClick={() => run(() => openProject(p.id))}
              >
                <LaptopMinimal />
                <span className="grow">
                  <strong>{leaf(p.path)}</strong>
                  <small>{p.path}</small>
                </span>
                <small>{ws?.id === p.id ? "Current" : "Open"}</small>
                <ArrowRight />
              </button>
            ))}
            {!localProjects.length && (
              <p>No local projects yet. Close this window to open a folder.</p>
            )}
          </>
        ) : form ? (
          <ConnectServer
            key={url}
            initial={{
              url,
              nickname: host?.nickname || config?.nickname || "",
            }}
            hosts={hosts}
            busy={busy}
            cancel={host ? () => show(false) : undefined}
            submit={(connect, invited) =>
              run(async () => {
                const config = await connect();
                const h = {
                  url: base(config.url),
                  nickname: config.nickname,
                  key: config.key,
                };
                if (invited) {
                  await remember(h, true);
                  setHosts(await savedHosts());
                  select(h);
                  list([]);
                  show(false);
                }
                const rows = await load(h, !invited);
                const target =
                  invited && rows.find((row) => row.id === config.projectId);
                if (target) {
                  const local = matching(target.repo);
                  pick(target);
                  folder(local || "");
                  copy(!local && !!target.repo);
                }
              })
            }
          />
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
              {origin ||
                "No Git remote. Files stay here. After sharing, you can publish a committed copy in Settings > Team sync."}
            </small>
            {copyChoice}
            {skipped > 0 && (
              <small>
                {skipped} previously shared items stay with their original
                project and will not be copied.
              </small>
            )}
            <p>
              Your private chats stay under This computer. The shared project
              uses the same folder and starts with separate chats. Copied items
              are independent. Server members see new chats, attachments and
              workspace names. Push code with Git.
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
                      (p) =>
                        identity(origin) &&
                        identity(p.repo) === identity(origin),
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
            {selected.repo ? (
              <small>{selected.repo}</small>
            ) : available ? (
              <div className="copyPanel">
                <strong>Copy from the owner</strong>
                <code>{description(available)}</code>
                <small>
                  Published {new Date(available.published).toLocaleString()}.
                  Includes the full branch history. Files do not update
                  automatically.
                </small>
              </div>
            ) : (
              <small>
                {problem ||
                  (available === null
                    ? "No download yet. Ask the owner to publish a copy in Team sync or send you the project with its Git history."
                    : "Checking for a project copy...")}
              </small>
            )}
            <div className="seg row">
              <button
                aria-pressed={!clone}
                disabled={busy}
                onClick={() => {
                  copy(false);
                  folder(matching(selected.repo) || "");
                }}
              >
                I have the folder
              </button>
              {(selected.repo || available) && (
                <button
                  aria-pressed={clone}
                  disabled={busy}
                  onClick={() => {
                    copy(true);
                    folder("");
                  }}
                >
                  Download a copy
                </button>
              )}
            </div>
            <label>
              {clone ? "Save to a new folder" : "Project folder"}
              <div className="row">
                <input
                  className="grow"
                  aria-label="Local checkout"
                  disabled={busy}
                  value={path}
                  onChange={(e) => folder(e.target.value)}
                />
                <button
                  title="Choose local folder"
                  disabled={busy}
                  onClick={async () => {
                    const dir = await open({ directory: true });
                    if (dir)
                      folder(
                        clone
                          ? dir +
                              "/" +
                              (!selected.repo
                                ? slug(selected.name, [])
                                : leaf(selected.repo)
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
            {current && !config && !clone && current === path && copyChoice}
            <p>
              New chats, attachments and tasks are visible to server members.{" "}
              {selected.repo
                ? "Push your code to share changes to project files."
                : "Use a shared Git remote for ongoing code changes."}
            </p>
            <div className="row">
              <button
                className="primary"
                disabled={
                  busy ||
                  !path.trim() ||
                  (clone && !selected.repo && !available)
                }
                onClick={() =>
                  run(() =>
                    connect(
                      selected,
                      path.trim(),
                      clone ? selected.repo : "",
                      false,
                      clone && !selected.repo
                        ? (available ?? undefined)
                        : undefined,
                    ),
                  )
                }
              >
                {clone ? "Download and open" : "Link and open"}
              </button>
              <button disabled={busy} onClick={() => pick(undefined)}>
                Back
              </button>
            </div>
          </>
        ) : (
          host && (
            <>
              <div className="row directoryHead">
                <div className="grow">
                  <h3>{new URL(host.url).host}</h3>
                  <small>
                    {loaded
                      ? host.nickname + " / " + (owner ? "Owner" : "Member")
                      : "Saved server"}
                  </small>
                </div>
                <button
                  title="Refresh projects"
                  disabled={busy}
                  onClick={() => run(() => load(host))}
                >
                  <RefreshCw />
                </button>
                <button
                  title="Edit connection"
                  disabled={busy}
                  onClick={() => {
                    add();
                    address(host.url);
                  }}
                >
                  <Settings2 />
                </button>
              </div>
              {ws && !config && loaded && owner && !match && (
                <div className="serverShare row">
                  <CloudUpload />
                  <div className="grow">
                    <strong>{leaf(current)}</strong>
                    <small>{origin || "Local repository"}</small>
                  </div>
                  <button
                    className="primary"
                    disabled={busy || !loaded || !(current in remotes)}
                    onClick={() => {
                      share(false);
                      create(true);
                    }}
                  >
                    Share with server
                  </button>
                </div>
              )}
              <div className="row">
                <strong className="grow">Projects</strong>
                <input
                  aria-label="Find a server project"
                  type="search"
                  placeholder="Find a project"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              {!visible.length && !busy && loaded && (
                <p>
                  {filter
                    ? "No matching projects."
                    : owner
                      ? ws && !config
                        ? "Share this project to start working together."
                        : "Open a repository to share it here."
                      : "No projects yet. Ask the owner to share one."}
                </p>
              )}
              {visible.map((row) => {
                const saved = recent.find(
                  (ref) =>
                    ref.server === host.url &&
                    ref.projectId === row.id &&
                    !ref.offline,
                );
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
                      if (saved) return void run(() => openProject(saved.id));
                      share(false);
                      pick(row);
                      folder(local || "");
                      copy(!local && !!row.repo);
                      fail("");
                    }}
                  >
                    <GitBranch />
                    <span className="grow">
                      <strong>{row.name}</strong>
                      <small>{row.repo || "No Git remote"}</small>
                    </span>
                    <small>
                      {linked
                        ? "Linked"
                        : saved
                          ? "Open"
                          : local
                            ? "Link project"
                            : row.repo
                              ? "Download"
                              : "Set up"}
                    </small>
                    <ArrowRight />
                  </button>
                );
              })}
              {ws?.session?.owner &&
                config &&
                base(config.url) === host.url &&
                invite && (
                  <button className="primary" onClick={invite}>
                    Invite a teammate
                  </button>
                )}
              <div className="row wrap directoryFoot">
                <small className="grow">
                  {owner
                    ? "Only you can add projects here."
                    : "Ask the server owner to share more projects."}
                </small>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      if (
                        !(await confirmAction(
                          "Forget this saved connection? Linked projects keep their own connection until disconnected.",
                        ))
                      )
                        return;
                      await forgetHost(host.url);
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
        {manage && !localMode && !form && !creating && !selected && (
          <button className="outline" onClick={manage}>
            {config ? "Manage project sync" : "Advanced connection"}
          </button>
        )}
      </section>
    </section>
  );
}
