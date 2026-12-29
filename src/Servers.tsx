import { useDownload, downloadFolder } from "./Download";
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
  Archive,
  MoreHorizontal,
} from "lucide-react";
import {
  directory,
  updateProject,
  HttpError,
  sharedLinks,
  type SharedLink,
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
    [archived, archiveList] = useState<DirectoryProject[]>(),
    [hasArchives, showArchives] = useState(false),
    [links, showLinks] = useState<{ id: string; links: SharedLink[] }>(),
    [edit, manageRow] = useState<string>(),
    [title, setTitle] = useState(""),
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
  const transfer = useDownload(path, !!selected && clone);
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
  const sameRepo = (p: DirectoryProject) =>
    !!identity(origin) && identity(p.repo) === identity(origin);
  const match = rows.find(sameRepo);
  const savedMatch = !match && archived?.find(sameRepo);
  async function change(
    row: DirectoryProject,
    update: { name: string } | { archived: boolean },
  ) {
    if (!host || busy) return;
    if (
      "archived" in update &&
      !(await confirmAction(
        update.archived
          ? "Archive " +
              row.name +
              " for everyone? This pauses sync, invitations and shared downloads. Git files and history stay intact. Queued changes will sync when you restore the project."
          : "Restore " +
              row.name +
              " for everyone? Queued changes from linked devices will sync, and unexpired invitations and downloads will work again.",
      ))
    )
      return;
    await run(async () => {
      try {
        await updateProject(
          host.url,
          host.key,
          row,
          archived?.some((p) => p.id === row.id) ?? false,
          update,
        );
      } catch (error) {
        if (error instanceof HttpError && error.code === 409) await load(host);
        throw error;
      }
      await load(host);
    });
  }
  function reviewLinks(row: DirectoryProject, remove?: SharedLink) {
    if (!host || busy) return;
    if (!remove && links?.id === row.id) return showLinks(undefined);
    void run(async () => {
      if (
        remove &&
        !(await confirmAction(
          "Revoke the " +
            (remove.type === "invites" ? "invitation for " : "download for ") +
            remove.name +
            "? The link will stop working permanently.",
        ))
      )
        return;
      showLinks({
        id: row.id,
        links: await sharedLinks(
          projectUrl(host.url, row.path),
          host.key,
          remove,
        ),
      });
    });
  }
  async function run(fn: () => Promise<unknown>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        fail(await connectionError(e));
    } finally {
      wait(false);
    }
  }
  async function load(h: Host, save = false) {
    ready(false);
    manageRow(undefined);
    archiveList(undefined);
    showLinks(undefined);
    showArchives(false);
    const {
      projects: data,
      owner,
      emptyRoot,
      archived,
      archivedCount,
    } = await directory(h.url, h.key);
    showArchives(!!archivedCount);
    archiveList(owner ? archived : undefined);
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
    if (checkout) await transfer.download(local, checkout);
    try {
      await link(
        local,
        "",
        { ...host!, url: target, projectId: row.id },
        !config && include && (created || (!checkout && current === local)),
      );
    } catch (e) {
      if (checkout) {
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
  const matchesFilter = (p: DirectoryProject) =>
    (p.name + " " + p.repo).toLowerCase().includes(filter.toLowerCase());
  const hiddenRows = archived?.filter(matchesFilter) || [];
  const reconnect =
    loaded &&
    host &&
    config &&
    base(config.url) === host.url &&
    config.key !== host.key &&
    rows.find((row) => row.id === config.projectId);
  const visible = rows.filter(
    (p) =>
      (p.id !== emptyRoot || config?.projectId === p.id) && matchesFilter(p),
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
        {busy && !transfer.active && (
          <small className="progressNotice" role="status">
            Connecting...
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
                "No download available. Give each teammate a copy of the project folder."}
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
                    const { projects: fresh, archived: old } = await directory(
                      host!.url,
                      host!.key,
                    );
                    archiveList(old);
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
                    if (old?.some(sameRepo)) {
                      create(false);
                      search("");
                      fail(
                        "This repository is archived. Restore the existing project below.",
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
              {selected.repo ||
                "Project files are not on this server. Ask the owner for a copy, then choose its folder."}
            </small>
            <div className="seg row">
              <button
                disabled={busy}
                aria-pressed={!clone}
                onClick={() => {
                  copy(false);
                  folder(matching(selected.repo) || current);
                }}
              >
                I have the folder
              </button>
              {selected.repo && (
                <button
                  disabled={busy}
                  aria-pressed={clone}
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
                      folder(clone ? downloadFolder(dir, selected.repo) : dir);
                  }}
                >
                  <FolderOpen />
                </button>
              </div>
            </label>
            {transfer.indicator}
            {current && !config && !clone && current === path && copyChoice}
            <p>
              New chats, attachments and tasks are visible to server members.
              Push your code to share changes to project files.
            </p>
            {!transfer.active && (
              <div className="row">
                <button
                  className="primary"
                  disabled={busy || !path.trim()}
                  onClick={() =>
                    run(() =>
                      connect(
                        selected,
                        path.trim(),
                        clone ? selected.repo : "",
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
            )}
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
              {reconnect && (
                <div className="serverShare row">
                  <div className="grow">
                    <strong>New sign-in available</strong>
                    <small>{reconnect.name} still uses the previous key.</small>
                  </div>
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() =>
                      run(() => connect(reconnect, current, "", true))
                    }
                  >
                    Reconnect project
                  </button>
                </div>
              )}
              {ws && !config && loaded && owner && !match && !savedMatch && (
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
              {!visible.length && !hiddenRows.length && !busy && loaded && (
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
                  <div key={row.id}>
                    <div className="row directoryItem">
                      <button
                        disabled={busy}
                        className="serverProject"
                        onClick={() => {
                          if (linked && manage) return manage();
                          if (saved)
                            return void run(() => openProject(saved.id));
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
                          <small>{row.repo || "Local copies only"}</small>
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
                                  : "Add folder"}
                        </small>
                        <ArrowRight />
                      </button>
                      {loaded && archived && (
                        <button
                          title={"Manage " + row.name}
                          aria-expanded={edit === row.id}
                          disabled={busy}
                          onClick={() => {
                            manageRow(edit === row.id ? undefined : row.id);
                            setTitle(row.name);
                          }}
                        >
                          <MoreHorizontal />
                        </button>
                      )}
                    </div>
                    {edit === row.id && loaded && (
                      <form
                        className="directoryEdit"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (title.trim() && title.trim() !== row.name)
                            void change(row, { name: title.trim() });
                        }}
                      >
                        <label>
                          Server project name
                          <input
                            autoFocus
                            disabled={busy}
                            maxLength={96}
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                          />
                        </label>
                        <div className="row wrap">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => change(row, { archived: true })}
                          >
                            <Archive />
                            Archive project
                          </button>
                          <span className="grow" />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => manageRow(undefined)}
                          >
                            Cancel
                          </button>
                          <button
                            className="primary"
                            disabled={
                              busy || !title.trim() || title.trim() === row.name
                            }
                          >
                            Save name
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
              {loaded && !owner && hasArchives && (
                <small>
                  Archived projects are hidden. Ask the owner to restore a
                  missing project.
                </small>
              )}
              {loaded && hiddenRows.length > 0 && (
                <details
                  className="sharedSpace"
                  open={
                    !!savedMatch ||
                    !!filter ||
                    !visible.length ||
                    hiddenRows.some((row) => row.id === config?.projectId)
                  }
                >
                  <summary>Archived ({hiddenRows.length})</summary>
                  {hiddenRows.map((row) => (
                    <div key={row.id}>
                      <div className="row wrap archivedProject">
                        <Archive />
                        <div className="grow">
                          <strong>{row.name}</strong>
                          <small>{row.repo || "Local copies only"}</small>
                          {row === savedMatch && (
                            <small>
                              This repository is already here. Restore it to
                              resume sharing.
                            </small>
                          )}
                        </div>
                        <button
                          disabled={busy}
                          aria-expanded={links?.id === row.id}
                          onClick={() => reviewLinks(row)}
                        >
                          Review links
                        </button>
                        <button
                          title={"Restore " + row.name}
                          disabled={busy}
                          onClick={() => change(row, { archived: false })}
                        >
                          Restore
                        </button>
                      </div>
                      {links?.id === row.id && (
                        <div className="directoryEdit">
                          {!links.links.length && (
                            <small>
                              No pending invitations or shared downloads.
                            </small>
                          )}
                          {links.links.map((link) => (
                            <div key={link.id} className="row">
                              <span className="grow">
                                {link.type === "invites" ? "Invite" : "Build"} /{" "}
                                {link.name}
                                <small>
                                  Expires{" "}
                                  {new Date(link.expires).toLocaleString()}
                                </small>
                              </span>
                              <button
                                disabled={busy}
                                onClick={() => reviewLinks(row, link)}
                              >
                                Revoke
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </details>
              )}
              {!reconnect &&
                ws?.session?.owner &&
                !archived?.some((row) => row.id === config?.projectId) &&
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
