import {
  scanCheckouts,
  checkRemote,
  accepts,
  type Result as RemoteCheck,
} from "./checkout-scan";
import type { Destination } from "./AvailableProjects";
import { useDownload, useSuggestedFolder } from "./Download";
import type { ProjectRef } from "./projects";
import { useEffect, useState } from "react";
import { savedHosts, forgetHost, remember, base, type Host } from "./hosts";
import {
  ProjectLocations,
  ServerHeading,
  ServerIdentity,
} from "./ProjectLocations";
import { saveServerName, useServerNames } from "./server-labels";
import { HostGuide, clearSetup, type Setup } from "./HostGuide";
import { LocalHost } from "./LocalHost";
import type { Invitation } from "./ProjectStart";
import { ConnectServer } from "./ConnectServer";
import { ProjectFolder } from "./ProjectFolder";
import {
  Server,
  LockKeyhole,
  Users,
  UserPlus,
  ArrowLeft,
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
  SyncClient,
  directory,
  updateProject,
  HttpError,
  GatewayError,
  sharedLinks,
  type SharedLink,
  projects,
  projectUrl,
  type Config,
  type DirectoryProject,
} from "../sync/client";
import {
  matchingFolders,
  type CheckoutAddresses,
  repositoryOptions,
  repositoryId as identity,
} from "../sync/repository";
import { leaf, slug } from "./native";
import { description, installCopy, publishedCopy } from "./ProjectCopy";
import type { ProjectCopy } from "../sync/protocol";
import { OwnerTools } from "./Team";
import { connectionError } from "./ConnectionCheck";
import type { Workspace } from "./session";
import { confirmAction } from "./confirm";

export type LinkProject = (
  path: string,
  clone: string,
  config: Config,
  include: boolean,
  profileId?: string,
) => Promise<void>;
export function Servers({
  shareCurrent = false,
  startingSetup,
  destination,
  lockInvite,
  invitation,
  ws,
  recent,
  link,
  manage,
  invite,
  openProject,
  local,
}: {
  shareCurrent?: boolean;
  lockInvite?: (busy: boolean) => void;
  destination?: Destination;
  startingSetup?: Setup;
  invitation?: Invitation;
  local: () => void;
  ws?: Workspace;
  recent: ProjectRef[];
  link: LinkProject;
  manage?: () => void;
  invite?: () => void;
  openProject: (id: string) => Promise<void>;
}) {
  useServerNames();
  const [direct, prepare] = useState(shareCurrent);
  const [guidance, explain] = useState("");
  const [hosts, setHosts] = useState<Host[]>([]),
    [host, select] = useState<Host>(),
    [incoming, offer] = useState(invitation),
    [issuing, setIssuing] = useState(false),
    [grant, inviteTo] = useState<{ target: DirectoryProject; host: string }>(),
    [guide, setup] = useState(false),
    [details, rememberSetup] = useState<Setup>(),
    [localMode, localOnly] = useState(false),
    [form, show] = useState(false),
    [repair, repairMode] = useState(false),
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
    [localRow, chooseLocal] = useState<string>(),
    [chosen, folder] = useState<string>(),
    [clone, copy] = useState<boolean>(),
    [transport, selectTransport] = useState(""),
    [review, record] = useState<RemoteCheck>(),
    [addressChoice, chooseAddress] = useState<string>(),
    [remotes, found] = useState<CheckoutAddresses>({}),
    [filter, search] = useState(""),
    [include, share] = useState(false),
    [creating, create] = useState(false),
    [name, rename] = useState(ws ? leaf(ws.key) : "");
  const { proposed, refresh } = useSuggestedFolder(
    clone && selected && chosen === undefined
      ? selected.repo || slug(selected.name, [])
      : "",
  );
  const config = ws?.p.config;
  const current = ws?.key || "";
  const [available, setAvailable] = useState<ProjectCopy | null>();
  const [problem, setProblem] = useState("");
  const [bundle, setTransfer] = useState<{
    label: string;
    controller?: AbortController;
  }>();
  const active = bundle?.controller;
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
      (e) => !e.deleted && e.sharedProject && ["task", "doc"].includes(e.type),
    ).length || 0;
  const origin = review?.choices
    ? addressChoice !== undefined && accepts(review, addressChoice)
      ? addressChoice
      : null
    : review?.url;
  const checkProblem = review?.problem;
  function updateCheck(path: string, result: RemoteCheck) {
    if (path === current) {
      record(result);
      chooseAddress((old) =>
        old !== undefined &&
        result.choices &&
        (old ? result.choices.includes(old) : result.choices.length === 0)
          ? old
          : undefined,
      );
    }
    found((prev) => ({ ...prev, [path]: result.choices || result.url }));
  }
  const paths = [current, ...recent.map((ref) => ref.path)].filter(Boolean);
  const checking = paths.some((p) => !Object.hasOwn(remotes, p));
  const incomplete = paths.some((p) => remotes[p] === null);
  const matching = (repo: string) => matchingFolders(repo, paths, remotes);
  const options = repositoryOptions(selected?.repo || "");
  const source = options.find((item) => item.url === transport) || options[0];
  const candidates = matching(selected?.repo || "");
  const firstMatch = candidates[0];
  const automatic =
    (!checking || firstMatch === current) && candidates.length === 1
      ? firstMatch
      : "";
  const path = chosen ?? (clone ? proposed : automatic);
  const transfer = useDownload(path, !!selected && !!clone);
  useEffect(() => {
    if (
      !selected ||
      clone !== undefined ||
      (selected.repo && checking && !firstMatch)
    )
      return;
    folder(undefined);
    copy(!firstMatch && !!selected.repo);
  }, [selected, clone, checking, firstMatch]);
  const sameRepo = (p: DirectoryProject) =>
    !!origin && !!identity(origin) && identity(p.repo) === identity(origin);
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
              " on " +
              host.url +
              " for everyone? This pauses sync, invitations and shared downloads. Git files and history stay intact. Queued changes will sync when you restore the project."
          : "Restore " +
              row.name +
              " on " +
              host.url +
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
            " on " +
            host.url +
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
      if (
        e instanceof HttpError &&
        e.code === 401 &&
        !(e instanceof GatewayError)
      )
        fail("Sign-in rejected. Use a new invitation or API key.");
      else if (!(e instanceof DOMException && e.name === "AbortError"))
        fail(await connectionError(e));
    } finally {
      wait(false);
    }
  }
  async function load(h: Host, save: boolean | Host = false) {
    chooseLocal(undefined);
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
      await remember(h, save);
      setHosts(await savedHosts());
    }
    ready(true);
    repairMode(false);
    createdRow(undefined);
    list(data);
    select(h);
    show(false);
    pick(undefined);
    create(false);
    search("");
    return data;
  }
  function prepareConnection(details: Setup) {
    rememberSetup(details);
    setup(false);
    address(details.server);
    show(true);
    fail("");
  }
  useEffect(() => {
    void run(async () => {
      let saved = await savedHosts();
      if (config && !saved.length) {
        await remember(config);
        saved = await savedHosts();
      }
      setHosts(saved);
      const location = config || ws?.p.previousLink;
      const requested = sessionStorage.getItem("openHost");
      sessionStorage.removeItem("openHost");
      if (startingSetup) {
        prepareConnection(startingSetup);
        return;
      }
      if (destination) {
        const server = saved.find((h) => h.url === destination.server);
        if (!server) {
          show(true);
          throw Error(
            "Server removed. Connect it again to see available projects.",
          );
        }
        select(server);
        if ("repair" in destination) {
          repairMode(true);
          address(server.url);
          show(true);
          return;
        }
        const rows = await load(server);
        const row = rows.find((p) => p.id === destination.projectId);
        if (!row || row.repo !== destination.repo)
          throw Error(
            "The shared project changed. Choose a project from the updated list.",
          );
        if (
          recent.some(
            (ref) => ref.server === server.url && ref.projectId === row.id,
          )
        )
          throw Error(
            "This project is already linked. Open its saved folder below.",
          );
        pick(row);
        folder(destination.folder || undefined);
        copy(destination.download);
        return;
      }
      const first =
        saved.find((h) => h.url === requested) ||
        saved.find((h) => location && h.url === base(location.url)) ||
        saved[0];
      if (incoming || !first) {
        show(true);
        return;
      }
      if (shareCurrent && saved.length > 1) return;
      select(first);
      await load(first);
    });
  }, []);
  useEffect(() => {
    const scan = new AbortController();
    scanCheckouts(paths, updateCheck, scan.signal);
    return () => scan.abort();
  }, [JSON.stringify(paths)]);
  async function connect(
    row: DirectoryProject,
    local: string,
    checkout = "",
    intent: "create" | "link" | "reconnect" = "link",
    download?: ProjectCopy,
    checked?: RemoteCheck,
  ) {
    const target = projectUrl(host!.url, row.path);
    if (intent === "reconnect" && !ws?.id)
      throw Error("Open the saved project before reconnecting.");
    if (
      checkout &&
      !repositoryOptions(row.repo).some((option) => option.url === checkout)
    )
      throw Error("Unsupported Git remote. Open a local checkout instead.");
    if (checkout || download) {
      const suggested = proposed === local;
      try {
        if (checkout) await transfer.download(local, checkout);
        else if (download) {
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
        }
      } catch (error) {
        if (
          suggested &&
          (error instanceof Error ? error.message : String(error)).startsWith(
            "Choose a new folder name",
          )
        ) {
          refresh();
          folder(undefined);
        }
        throw error;
      } finally {
        setTransfer(undefined);
      }
      folder(local);
    } else if (intent !== "reconnect") {
      const result = checked ?? (await checkRemote(local, true));
      const problem = result.problem;
      if (
        intent === "link" &&
        row.repo &&
        result.choices &&
        accepts(result, row.repo) &&
        !(await confirmAction(
          "This folder has several Git addresses. Link " +
            local +
            " to " +
            row.name +
            " on " +
            host!.url +
            " using " +
            row.repo +
            "?",
        ))
      )
        return;
      if (intent === "create" && !accepts(result, row.repo))
        throw Error(
          "Project shared. " +
            (problem || "The Git address changed.") +
            " Retry to link this folder.",
        );
      if (
        intent === "link" &&
        (!row.repo || !accepts(result, row.repo)) &&
        !(await confirmAction(
          (problem ? problem + " " : "The Git remote cannot be matched. ") +
            "Link this folder to " +
            row.name +
            " on " +
            host!.url +
            " anyway?",
        ))
      )
        return;
    }
    try {
      await link(
        local,
        "",
        { ...host!, url: target, projectId: row.id },
        !download &&
          !config &&
          include &&
          (intent === "create" || (!checkout && current === local)),
        intent === "reconnect" ? ws?.id : undefined,
      );
    } catch (e) {
      if (checkout || download) {
        copy(false);
        folder(local);
      }
      throw e;
    }
  }
  const add = () => {
    repairMode(false);
    rememberSetup(undefined);
    localOnly(false);
    setup(false);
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
      Review local tasks and docs after linking
    </label>
  );
  const reconnect =
    loaded &&
    host &&
    config &&
    base(config.url) === host.url &&
    config.key !== host.key &&
    rows.find((row) => row.id === config.projectId);
  const matchesFilter = (p: DirectoryProject) =>
    (p.name + " " + p.repo).toLowerCase().includes(filter.toLowerCase());
  const hiddenRows = archived?.filter(matchesFilter) || [];
  const savedLink = config || ws?.p.previousLink;
  const connection = manage &&
    !form &&
    savedLink?.projectId &&
    base(savedLink.url) === host?.url && (
      <button className="outline" disabled={busy || issuing} onClick={manage}>
        {config ? "Manage project sync" : "Open sync settings"}
      </button>
    );
  const availableRows = rows.filter(
    (p) => p.id !== emptyRoot || config?.projectId === p.id || p === match,
  );
  const visible = availableRows.filter(matchesFilter);
  const choosing =
    !form && !localMode && !grant && !creating && !guide && !!selected;
  function focusFolder() {
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          '.joinProject .projectFolder [aria-label="Local checkout"]',
        )
        ?.focus(),
    );
  }
  function download() {
    focusFolder();
    copy(true);
    folder(undefined);
  }
  const canShare = ws && !config && loaded && owner && !match && !savedMatch;
  const decided =
    direct &&
    !busy &&
    loaded &&
    !!host &&
    !!review &&
    !form &&
    !localMode &&
    !guide;
  const existing =
    match &&
    !recent.some(
      (ref) => ref.server === host?.url && ref.projectId === match.id,
    )
      ? match
      : undefined;
  const reviewShare =
    decided &&
    !error &&
    !selected &&
    !config &&
    !incoming &&
    current &&
    !review?.choices &&
    origin != null;
  useEffect(() => {
    if (direct && !busy && incoming) {
      prepare(false);
      return;
    }
    if (!decided || error) return;
    if (match && !existing)
      explain("Already shared here. Open the linked project below.");
    else if (!owner && !existing)
      explain(
        "Only the server owner can share a new project. Ask them to add this repository.",
      );
    else if (savedMatch)
      explain("This project was archived. Restore it below to share again.");
    prepare(false);
    if (!reviewShare) return;
    share(false);
    if (existing) {
      pick(existing);
      folder(current);
      copy(false);
    } else if (canShare) {
      create(true);
    }
  }, [
    direct,
    busy,
    incoming,
    error,
    decided,
    reviewShare,
    current,
    existing,
    canShare,
    match,
    savedMatch,
    owner,
  ]);
  function chooseServer(h?: Host) {
    explain("");
    if (!h) prepare(false);
    folder(undefined);
    copy(undefined);
    share(false);
    chooseAddress(undefined);
    inviteTo(undefined);
    offer(undefined);
    localOnly(!h);
    setup(false);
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
  }
  if (
    direct &&
    !incoming &&
    !host &&
    !busy &&
    !form &&
    !localMode &&
    hosts.length > 1
  )
    return (
      <section className="projectBrowser chooseDestination">
        {error && <p role="alert">{error}</p>}
        <div className="shareTarget">
          <h3>Where do you want to share {leaf(current)}?</h3>
          <p>
            Choose a server to check for an existing team project. You can
            review before sharing.
          </p>
        </div>
        <ProjectLocations
          hosts={hosts}
          destinations
          busy={busy}
          add={add}
          select={chooseServer}
        />
      </section>
    );
  const confirmShare = creating && !form && !localMode && !grant && !guide;
  return (
    <section
      className={
        choosing || confirmShare
          ? "projectBrowser joinProject"
          : incoming
            ? "projectBrowser acceptingTeam"
            : "projectBrowser"
      }
    >
      {!incoming && !choosing && !confirmShare && (
        <ProjectLocations
          hosts={hosts}
          active={localMode ? "" : form ? undefined : host?.url}
          busy={busy || issuing}
          add={() => {
            inviteTo(undefined);
            offer(undefined);
            add();
          }}
          select={chooseServer}
        />
      )}
      <section className="serverDirectory">
        {error && <p role="alert">{error}</p>}
        {direct && host && !busy && error && !loaded && !form && (
          <button className="outline" onClick={() => chooseServer(host)}>
            Retry connection
          </button>
        )}

        {busy && !transfer.active && (
          <small className="progressNotice" role="status">
            {bundle?.label || "Connecting..."}
            {active && (
              <button type="button" onClick={() => active.abort()}>
                Cancel download
              </button>
            )}
          </small>
        )}
        {!incoming &&
        grant &&
        owner &&
        host &&
        host.url === grant.host &&
        loaded ? (
          <DirectoryInvite
            key={grant.host + grant.target.id}
            busy={issuing}
            lock={(pending) => {
              setIssuing(pending);
              lockInvite?.(pending);
            }}
            host={host}
            project={grant.target}
            back={() => inviteTo(undefined)}
          />
        ) : localMode ? (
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
            <button className="outline" disabled={busy} onClick={local}>
              <FolderOpen /> Open or create a local project
            </button>
          </>
        ) : guide ? (
          <>
            <button
              type="button"
              className="backToProjects"
              onClick={() => setup(false)}
            >
              Back to sign-in
            </button>
            <HostGuide initial={details} connect={prepareConnection} />
          </>
        ) : form ? (
          <>
            {details && details.server === url && !incoming && (
              <button
                className="backToProjects"
                type="button"
                disabled={busy}
                onClick={() => setup(true)}
              >
                Back to setup
              </button>
            )}
            <ConnectServer
              key={incoming ? "invite" : url}
              initial={{
                url,
                invitation: incoming,
                repair,
                nickname:
                  hosts.find((h) => incoming && h.url === base(incoming.url))
                    ?.nickname ||
                  host?.nickname ||
                  config?.nickname ||
                  "",
              }}
              hosts={hosts}
              busy={busy}
              clearError={() => fail("")}
              saved={(h) => {
                offer(undefined);
                select(h);
                show(false);
                list([]);
                void run(() => load(h));
              }}
              cancel={host ? () => show(false) : undefined}
              submit={(connect, invited, previous) => {
                if (invited) lockInvite?.(true);
                void run(async () => {
                  const config = await connect();
                  const h = {
                    url: base(config.url),
                    nickname: config.nickname,
                    key: config.key,
                  };
                  if (invited) {
                    setHosts(await savedHosts());
                  }
                  const rows = await load(h, previous || !invited);
                  if (details?.server === h.url) {
                    clearSetup();
                    rememberSetup(undefined);
                  }
                  if (invited) offer(undefined);
                  const target =
                    invited &&
                    rows.find(
                      (row) =>
                        row.id === config.projectId &&
                        projectUrl(h.url, row.path) === config.url,
                    );
                  if (invited && config.projectId && !target)
                    throw Error(
                      "Your sign-in is saved. The invited project is unavailable. Ask the owner to check whether it was archived.",
                    );
                  if (target) {
                    share(false);
                    selectTransport("");
                    pick(target);
                    copy(undefined);
                  }
                }).finally(() => {
                  if (invited) lockInvite?.(false);
                });
              }}
            />
            {!url && !incoming && (
              <>
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => setup(true)}
                >
                  Set up a team server
                </button>
                <details className="localHostSetup">
                  <summary>Try sync on this computer</summary>
                  <LocalHost
                    compact
                    disabled={busy}
                    connect={async (h) => {
                      await load(h, true);
                    }}
                  />
                </details>
              </>
            )}
          </>
        ) : creating ? (
          <>
            <div className="projectSource">
              <Server />
              <div>
                <h3>Share with server</h3>
                <ServerIdentity url={host!.url} />
                <small dir="ltr">{current}</small>
              </div>
            </div>
            {pending && !busy && (
              <p role="status">
                Shared on the server. This folder has not finished linking.
                Retry here, or open {pending.name} from Server projects later.
              </p>
            )}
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
                (review?.choices
                  ? "No Git address will be sent. Files stay here. If the project is already on this server, link it instead."
                  : "No Git remote. Files stay here. After sharing, you can publish a committed copy in Settings > Team sync.")}
            </small>
            {copyChoice}
            {skipped > 0 && (
              <small>
                {skipped} previously shared items stay with their original
                project and will not be copied.
              </small>
            )}
            <SharingScope local remote={!!origin} />
            <div className="row joinActions">
              <button
                className="primary"
                disabled={busy || !name.trim()}
                onClick={() =>
                  run(async () => {
                    if (pending) return connect(pending, current, "", "create");
                    const { projects: fresh, archived: old } = await directory(
                      host!.url,
                      host!.key,
                    );
                    archiveList(old);
                    list(fresh);
                    const check = await checkRemote(current, true);
                    if (
                      origin == null ||
                      !(
                        check.url === origin ||
                        (review?.choices &&
                          check.choices &&
                          (origin
                            ? check.choices.includes(origin)
                            : !check.choices.length))
                      )
                    ) {
                      updateCheck(current, check);
                      create(false);
                      throw Error(
                        check.url === null && !check.choices
                          ? "Could not verify the Git address. Nothing was shared."
                          : "The Git address changed. Review it before sharing.",
                      );
                    }
                    if (!origin) {
                      const sameName = (row: DirectoryProject) =>
                        !row.repo &&
                        row.name.toLowerCase() === name.trim().toLowerCase();
                      const previous =
                        fresh.find(sameName) || old?.find(sameName);
                      if (previous) {
                        create(false);
                        search(previous.name);
                        fail(
                          "A project without a Git address already has this name. Check the existing project below before sharing. For a different project, choose another name.",
                        );
                        return;
                      }
                    }
                    const existing = fresh.find(sameRepo);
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
                    const related =
                      check.choices &&
                      [...fresh, ...(old || [])].find(
                        (p) => p.repo && accepts(check, p.repo),
                      );
                    if (
                      related &&
                      !(await confirmAction(
                        "Another Git address for this folder is already shared as " +
                          related.name +
                          ". To link that project, cancel and choose its address. Create a separate project for " +
                          origin +
                          "?",
                      ))
                    )
                      return;
                    const [row] = await projects(host!.url, host!.key, {
                      name: name.trim(),
                      repo: origin,
                    });
                    list([row, ...fresh]);
                    createdRow(row);
                    await connect(row, current, "", "create", undefined, check);
                  })
                }
              >
                {pending ? "Retry link" : "Share project"}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  if (pending) {
                    explain(
                      pending.name +
                        " is shared on the server. Choose its folder below to finish linking.",
                    );
                    search(pending.name);
                  }
                  createdRow(undefined);
                  create(false);
                }}
              >
                {pending ? "Finish later" : "Cancel"}
              </button>
            </div>
          </>
        ) : selected && clone === undefined ? (
          <>
            <small role="status">Checking folders...</small>
            <div className="row">
              <button
                onClick={() => {
                  copy(false);
                  folder("");
                }}
              >
                Choose folder
              </button>
              <button
                onClick={() => {
                  copy(true);
                  folder(undefined);
                }}
              >
                Download anyway
              </button>
              <button onClick={() => pick(undefined)}>Cancel</button>
            </div>
          </>
        ) : selected ? (
          <>
            <div className="projectSource">
              <Server />
              <div>
                <h3>
                  <span>Join </span>
                  <bdi>{selected.name}</bdi>
                </h3>
                <ServerIdentity url={host!.url} />
                {selected.repo && <small dir="ltr">{selected.repo}</small>}
              </div>
            </div>
            {(incomplete ||
              (destination?.incomplete &&
                selected.id === destination.projectId)) &&
              clone && (
                <small role="status">
                  Some recent folders could not be checked. If you already have
                  this project, choose I have the folder.
                </small>
              )}
            {selected.repo ? null : available ? (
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
            <ProjectFolder
              key={selected.id + String(clone)}
              clone={!!clone}
              path={path}
              name={selected.repo || slug(selected.name, [])}
              current={current}
              candidates={candidates}
              proposed={proposed}
              folder={folder}
              busy={busy}
              download={selected.repo || available ? download : undefined}
            >
              <div className="seg row">
                <button
                  aria-pressed={!clone}
                  disabled={busy}
                  onClick={() => {
                    focusFolder();
                    copy(false);
                    folder(candidates.length ? automatic : current);
                  }}
                >
                  I have the folder
                </button>
                {(selected.repo || available) && (
                  <button
                    aria-pressed={clone}
                    disabled={busy}
                    onClick={download}
                  >
                    Download a copy
                  </button>
                )}
              </div>
              {clone && selected.repo && !source && (
                <p role="alert">
                  This address cannot be downloaded here. Get a local copy with
                  Git and choose I have the folder.
                </p>
              )}
              {clone && options.length > 1 && (
                <label>
                  Download using
                  <select
                    aria-label="Download using"
                    value={source.url}
                    onChange={(e) => selectTransport(e.target.value)}
                  >
                    {options.map((o) => (
                      <option key={o.url} value={o.url}>
                        {o.label} /{" "}
                        {o.label === "HTTPS" ? "Git sign-in" : "SSH key"}
                      </option>
                    ))}
                  </select>
                  {source.url !== selected.repo && <small>{source.url}</small>}
                  <small>
                    Use the Git account that has access to this repository.
                  </small>
                </label>
              )}
            </ProjectFolder>
            {transfer.indicator}
            {current && !config && !clone && current === path && copyChoice}
            <SharingScope
              local={
                !clone && recent.some((ref) => ref.path === path && !ref.server)
              }
              remote={!!selected.repo}
            />
            {!transfer.active && (
              <div className="row joinActions">
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !path.trim() ||
                    (clone && (selected.repo ? !source : !available))
                  }
                  onClick={() =>
                    run(() =>
                      connect(
                        selected,
                        path.trim(),
                        clone && selected.repo ? source?.url : "",
                        "link",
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
            )}
          </>
        ) : (
          host && (
            <>
              <ServerHeading
                key={"heading:" + host.url}
                url={host.url}
                busy={busy}
                status={
                  loaded
                    ? host.nickname + " / " + (owner ? "Owner" : "Member")
                    : "Saved server"
                }
              >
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
              </ServerHeading>
              {guidance && !busy && !error && <p role="status">{guidance}</p>}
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
                      run(() => connect(reconnect, current, "", "reconnect"))
                    }
                  >
                    Reconnect project
                  </button>
                </div>
              )}
              {review?.choices && owner && ws && !config && (
                <label>
                  Git address for teammates
                  <small>{review.problem}</small>
                  <select
                    aria-label="Git address for teammates"
                    value={addressChoice ?? "-"}
                    disabled={busy}
                    onChange={(e) =>
                      chooseAddress(
                        e.target.value === "-" ? undefined : e.target.value,
                      )
                    }
                  >
                    <option value="-">
                      {review.choices.length
                        ? "Select an address"
                        : "No supported address"}
                    </option>
                    {review.choices.length ? (
                      review.choices.map((url) => (
                        <option key={url} value={url}>
                          {url}
                        </option>
                      ))
                    ) : (
                      <option value="">Share without a Git address</option>
                    )}
                  </select>
                </label>
              )}
              {canShare && (
                <div className="serverShare row">
                  <CloudUpload />
                  <div className="grow">
                    <strong>{leaf(current)}</strong>
                    <small>
                      {origin === undefined
                        ? "Checking folder..."
                        : origin === null
                          ? review?.choices
                            ? "Select an option above"
                            : checkProblem
                          : origin || "Local repository"}
                    </small>
                  </div>
                  <button
                    className="primary"
                    disabled={
                      busy ||
                      !loaded ||
                      origin === undefined ||
                      (origin === null && !!review?.choices)
                    }
                    onClick={() => {
                      if (origin === null)
                        return void run(async () => {
                          const result = await checkRemote(current, true);
                          updateCheck(current, result);
                          if (result.url === null && !result.choices)
                            throw Error(result.problem);
                        });
                      share(false);
                      create(true);
                    }}
                  >
                    {origin === null && !review?.choices
                      ? "Retry check"
                      : "Share with server"}
                  </button>
                </div>
              )}
              {(availableRows.length > 0 || !!archived?.length || filter) && (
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
              )}
              {!visible.length && !hiddenRows.length && !busy && loaded && (
                <p>
                  {filter
                    ? "No matching projects."
                    : owner
                      ? canShare && origin === null && !review?.choices
                        ? "Shed needs to verify this folder before you can share it."
                        : canShare
                          ? "Share the open project first. Then invite teammates to join."
                          : savedMatch
                            ? "Restore the archived project to resume sharing."
                            : "Open a repository to share it here."
                      : "No projects yet. Ask the owner to share one."}
                </p>
              )}
              {visible.map((row) => {
                const profiles = recent.filter(
                  (ref) => ref.server === host.url && ref.projectId === row.id,
                );
                const saved =
                  profiles.find((ref) => ref.id === ws?.id) ||
                  profiles.find((ref) => !ref.offline) ||
                  profiles[0];
                const local = matching(row.repo)[0];
                const linked =
                  config?.projectId === row.id && base(config.url) === host.url;
                const different = linked && config.key !== host.key;
                const chooseAnother = () => {
                  share(false);
                  selectTransport("");
                  pick(row);
                  copy(undefined);
                  fail("");
                };
                const openSaved = (existing: Pick<ProjectRef, "path" | "id">) =>
                  void run(async () => {
                    try {
                      await link(
                        existing.path,
                        "",
                        {
                          ...host,
                          url: projectUrl(host.url, row.path),
                          projectId: row.id,
                        },
                        false,
                        existing.id,
                      );
                    } catch (e) {
                      if (!(
                        e instanceof DOMException && e.name === "AbortError"
                      ))
                        chooseLocal(row.id);
                      throw e;
                    }
                  });
                const multiple = profiles.length > 1;
                return (
                  <div key={row.id}>
                    <div className="row directoryItem">
                      <button
                        disabled={busy}
                        className="serverProject"
                        onClick={() => {
                          if (multiple || saved?.offline)
                            return chooseLocal(
                              localRow === row.id ? undefined : row.id,
                            );
                          if (linked && !different && manage) return manage();
                          const existing =
                            linked && ws ? { path: ws.key, id: ws.id } : saved;
                          if (existing) return openSaved(existing);
                          chooseAnother();
                        }}
                      >
                        <GitBranch />
                        <span className="grow">
                          <strong>{row.name}</strong>
                          <small>
                            {multiple
                              ? profiles.length + " folders"
                              : saved?.path || row.repo || "No Git remote"}
                          </small>
                        </span>
                        <small>
                          {multiple || saved?.offline
                            ? "Choose folder"
                            : different
                              ? "Choose sign-in"
                              : linked
                                ? "Linked"
                                : saved
                                  ? "Open"
                                  : checking && row.repo && !local
                                    ? "Checking folders..."
                                    : local
                                      ? "Link project"
                                      : row.repo
                                        ? "Download"
                                        : "Add folder"}
                        </small>
                        <ArrowRight />
                      </button>
                      {loaded && owner && !linked && (
                        <button
                          title={
                            "Invite to server, open " + row.name + " first"
                          }
                          disabled={busy}
                          onClick={() => {
                            fail("");
                            inviteTo({ target: row, host: host.url });
                          }}
                        >
                          <UserPlus />
                        </button>
                      )}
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
                    {localRow === row.id && (
                      <div className="folderMatches">
                        {profiles.map((ref) => (
                          <button
                            key={ref.id}
                            className="serverProject"
                            disabled={busy}
                            onClick={() => openSaved(ref)}
                          >
                            <FolderOpen />
                            <span className="grow">
                              <small>{ref.path}</small>
                            </span>
                            {ref.offline ? "Reconnect" : "Open"}
                          </button>
                        ))}
                        <button disabled={busy} onClick={chooseAnother}>
                          Choose another folder
                        </button>
                      </div>
                    )}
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
                    Invite to server
                  </button>
                )}
              <div className="row wrap directoryFoot">
                <small className="grow">
                  {owner
                    ? "Only you can add projects here."
                    : "Ask the server owner to share more projects."}
                </small>
              </div>
              <details className="serverOptions" key={host.url}>
                <summary>Connection options</summary>
                {loaded && connection}
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      if (
                        !(await confirmAction(
                          "Forget " +
                            host.url +
                            " and its name on this device? Linked projects keep their own connection until disconnected.",
                        ))
                      )
                        return;
                      await forgetHost(host.url);
                      try {
                        saveServerName(host.url, "");
                      } catch {
                        fail(
                          "The server was forgotten, but Shed could not clear its name on this device.",
                        );
                      }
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
              </details>
            </>
          )
        )}
        {!localMode &&
          !creating &&
          !selected &&
          !busy &&
          error &&
          (!loaded || form) &&
          connection}
      </section>
    </section>
  );
}

function SharingScope({ local, remote }: { local: boolean; remote: boolean }) {
  return (
    <div className="sharingScope">
      {local && (
        <p>
          <b>
            <LockKeyhole />
            This computer
          </b>
          <span>
            Your local project keeps its chats and tasks. Both spaces use the
            same files.
          </span>
        </p>
      )}
      <p>
        <b>
          <Users />
          Team
        </b>
        <span>
          Everyone on this server can see new team chats, agent activity,
          attachments, tasks and docs. Messages and command output can include
          local paths and personal information.
        </span>
      </p>
      <p>
        <b>
          <GitBranch />
          Files
        </b>
        <span>
          {remote
            ? "Push changes with Git to share updated files."
            : "Use a shared Git remote for ongoing code changes."}
        </span>
      </p>
      <details>
        <summary>What else is shared?</summary>
        <span>
          Members see workspace names, branches, commit IDs, actions, asset
          license notes, shared preferences and presence, even before you push.
          Filename, cursor and typing previews are optional. Sharing a revision
          can include earlier messages and attachments. Use a private chat to
          keep that conversation off the server. Shed saves the sign-in key on
          this device to reconnect.
        </span>
      </details>
    </div>
  );
}

function DirectoryInvite({
  host,
  project,
  back,
  lock,
  busy,
}: {
  lock: (pending: boolean) => void;
  busy: boolean;
  host: Host;
  project: DirectoryProject;
  back: () => void;
}) {
  const [verified, ready] = useState<{ client: SyncClient; name: string }>();
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    ready(undefined);
    fail("");
    notify("");
    const client = new SyncClient({
      nickname: host.nickname,
      key: host.key,
      url: projectUrl(host.url, project.path),
      projectId: project.id,
    });
    let active = true;
    client
      .verifyOwner()
      .then(({ name }) => {
        if (active) ready({ client, name });
      })
      .catch(async (e) => {
        const message = await connectionError(e);
        if (active) fail(message);
      });
    return () => {
      active = false;
      client.stop();
    };
  }, [host.url, host.key, host.nickname, project.id, project.path, attempt]);
  return (
    <>
      <button className="backToProjects" disabled={busy} onClick={back}>
        <ArrowLeft /> Server projects
      </button>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button onClick={() => retry(attempt + 1)}>Retry verification</button>
        </>
      ) : verified ? (
        <>
          <OwnerTools
            compact
            projectName={verified.name}
            client={verified.client}
            lockInvite={(pending) => {
              if (!pending) notify("");
              lock(pending);
            }}
            notify={notify}
          />
          {notice && <small role="status">{notice}</small>}
        </>
      ) : (
        <p role="status">Checking owner access...</p>
      )}
    </>
  );
}
