import {
  type ProjectRef,
  projectLocation,
  projectName,
  projectLabel,
} from "./projects";
import { AvailableProjects, type Destination } from "./AvailableProjects";
import { useServerNames } from "./server-labels";
import { LocationText } from "./ProjectLocations";
import {
  createContext,
  useState,
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
  type ReactNode,
  type MouseEvent,
} from "react";
import {
  FolderOpen,
  LaptopMinimal,
  Users,
  Server,
  Activity,
  CircleAlert,
  Check,
  Plus,
  Search,
  X,
  ChevronUp,
  ChevronDown,
  Command,
  ChevronLeft,
  ChevronRight,
  Copy,
  Paperclip,
  ExternalLink,
  Eye,
  GitBranch,
  MessageSquare,
  Pin,
  Star,
  Archive,
  Trash2,
  Pencil,
  ArrowRight,
  FileCode2,
  Settings,
  ListChecks,
  CirclePause,
} from "lucide-react";
import { createPortal } from "react-dom";
import type { Workspace } from "./session";
import { projectActivity } from "./project-activity";
import { leaf } from "./native";
import { Pop } from "./controls";
import { searchText } from "./search";
export type Action = { name: string; run: () => unknown; key?: string };
function arrowNavigation(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  e.preventDefault();
  const list = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>(
      "input,button:not(:disabled)",
    ),
  );
  const i = list.indexOf(e.target as HTMLElement);
  list[
    (i + (e.key === "ArrowUp" ? -1 : 1) + list.length) % list.length
  ]?.focus();
}
export function AgentMenu({
  projects,
  profiles,
  open,
  current,
}: {
  projects: Workspace[];
  profiles: ProjectRef[];
  current: Workspace;
  open: (ws: Workspace, root: string, id: string) => Promise<void>;
}) {
  useServerNames();
  const host = document.getElementById("agentSlot");
  const groups = projectActivity(projects, profiles);
  const rows = groups.flatMap((g) => g.rows);
  if (!host || !rows.length) return null;
  const running = rows.filter((r) => r.status === "Running").length;
  const waiting = rows.filter((r) => r.status === "Waiting").length;
  const finished = rows.filter((r) => r.status === "Finished").length;
  const attention = rows.length - running - finished - waiting;
  const summary = [
    attention && attention + " to review",
    running && running + " running",
    waiting && waiting + " waiting",
    finished && finished + " finished",
  ]
    .filter(Boolean)
    .join(", ");
  return createPortal(
    <Pop
      cls="agentTrigger"
      title="Agent activity"
      label={
        <>
          {attention ? <CircleAlert /> : <Activity />}
          <strong aria-live="polite">{summary}</strong>
        </>
      }
    >
      {(close) => (
        <div className="agentMenu" onKeyDown={arrowNavigation}>
          <div className="row">
            <strong className="grow">Agent activity</strong>
            {finished > 0 && (
              <button
                onClick={() => {
                  if (finished === rows.length) close();
                  for (const group of groups)
                    for (const item of group.rows)
                      if (item.status === "Finished")
                        group.ws.results.delete(item.thread);
                  current.render();
                }}
              >
                Clear finished
              </button>
            )}
          </div>
          {groups.map(({ ws, name, location, rows }) => (
            <section key={ws.id} className="agentGroup">
              <div className="agentGroupName">
                <strong>{name}</strong>
                <small>
                  <LocationText value={location} />
                </small>
              </div>
              {rows.map((item) => (
                <button
                  key={item.thread}
                  data-autofocus=""
                  aria-current={ws === current && ws.viewing === item.thread}
                  onClick={() => {
                    close();
                    void open(ws, item.root, item.thread);
                  }}
                >
                  {item.status === "Running" ? (
                    <Activity className="liveRun" />
                  ) : item.status === "Finished" ? (
                    <Check />
                  ) : item.status === "Paused" ? (
                    <CirclePause />
                  ) : (
                    <CircleAlert className="attention" />
                  )}
                  <div className="grow">
                    <strong>{item.chat}</strong>
                    <small>
                      {item.branch} / {item.provider}
                      {item.tool && " / " + item.tool}
                    </small>
                  </div>
                  <div className="activityState">
                    {item.status}
                    {item.queued > 0 && (
                      <small>
                        {item.queued} {item.paused ? "paused" : "queued"}
                      </small>
                    )}
                  </div>
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
    </Pop>,
    host,
  );
}
export function Loading({ label }: { label: string }) {
  return (
    <div className="boot" role="status">
      <img src="/shed.svg" width={54} alt="" />
      <strong>Shed</strong>
      <span>{label}</span>
      <div />
    </div>
  );
}
export function Switcher({
  project,
  projects = [],
  items,
  pick,
  more,
  servers,
  local,
  compact,
}: {
  project: string;
  projects?: Workspace[];
  items: ProjectRef[];
  pick: (path: string) => void;
  local?: () => void;
  more: () => void;
  servers?: (destination?: Destination) => void;
  compact?: boolean;
}) {
  const [query, Q] = useState("");
  useServerNames();
  const [shown, show] = useState(0);
  const current = items.find((ref) => ref.id === project);
  const label = current ? projectName(current) : leaf(project);
  const location = current ? projectLocation(current) : "This computer";
  const matches = items.filter((ref) =>
    searchText(
      [
        /[\\/]/.test(query) ? ref.path : leaf(ref.path),
        ref.server,
        ref.title,
        projectLocation(ref),
        ref.server ? "server team" : "local only me",
      ].join(" "),
      query,
    ),
  );
  const same = matches.filter((ref) => ref.path === current?.path);
  const others = matches.filter((ref) => ref.path !== current?.path);
  const identity = (ref: ProjectRef) =>
    JSON.stringify([ref.server, projectName(ref)]);
  const paths = new Map<string, Set<string>>();
  for (const ref of items) {
    const key = identity(ref);
    if (!paths.has(key)) paths.set(key, new Set());
    paths.get(key)!.add(ref.path);
  }
  const offerLocal =
    local &&
    current?.server &&
    !items.some((ref) => ref.path === current.path && !ref.server) &&
    (!query ||
      searchText(
        "This computer local only me " +
          (/[\\/]/.test(query) ? current.path : leaf(current.path)),
        query,
      ));
  const variants = same.length > 1 || offerLocal;
  const groups = new Map<string, ProjectRef[]>();
  for (const ref of others) {
    const refs = groups.get(ref.path) ?? [];
    refs.push(ref);
    groups.set(ref.path, refs);
  }
  return (
    <Pop
      title="Switch project"
      onOpen={() => show((n) => n + 1)}
      onDismiss={() => {
        show(0);
        Q("");
      }}
      cls={compact ? "switcher compactProject" : "switcher"}
      label={
        <>
          {current?.server ? <Server /> : <LaptopMinimal />}
          <span className="currentProject" title={label + " / " + location}>
            <strong>{label}</strong>
            <small>
              <LocationText
                value={current ? projectLocation(current, true) : location}
              />
            </small>
          </span>
        </>
      }
    >
      {(close) => {
        function run(action: () => void) {
          close();
          Q("");
          action();
        }
        function item(ref: ProjectRef, group?: string) {
          const name = projectName(ref),
            place = projectLocation(ref);
          const duplicate = paths.get(identity(ref))!.size > 1;
          return (
            <button
              key={ref.id}
              data-project
              title={name + " / " + place + "\n" + ref.path}
              aria-current={project === ref.id}
              onClick={() =>
                run(() => {
                  if (project !== ref.id) pick(ref.id);
                })
              }
            >
              {ref.server ? group ? <Users /> : <Server /> : <LaptopMinimal />}
              {group ? (
                <span className="spaceName grow">
                  <strong>
                    {ref.server
                      ? ref.offline
                        ? "Offline"
                        : "Team"
                      : "Only me"}
                  </strong>
                  <small>
                    <LocationText
                      value={
                        (ref.server && name !== group ? name + " / " : "") +
                        projectLabel({ ...ref, offline: false })
                      }
                    />
                  </small>
                </span>
              ) : (
                <span className="grow">
                  <strong>{name}</strong>
                  <small>
                    <LocationText value={place} />
                    {duplicate && " / " + ref.path}
                  </small>
                </span>
              )}
              {projects.some((ws) => ws.id === ref.id && ws.jobs.size > 0) && (
                <Activity className="liveRun" aria-label="Agent running" />
              )}
              {project === ref.id && <Check />}
            </button>
          );
        }
        function folderRows(refs: ProjectRef[], addLocal = false) {
          const first = refs[0] ?? (addLocal ? current : undefined);
          if (!first) return null;
          if (refs.length === 1 && !addLocal) return item(first);
          const titles = [
            ...new Set(refs.filter((ref) => ref.server).map(projectName)),
          ];
          const group = titles.length === 1 ? titles[0] : leaf(first.path);
          return (
            <section
              key={first.path}
              className="checkoutSpaces"
              aria-label={group + " spaces"}
            >
              <div className="spaceFolder">
                <FolderOpen />
                <div>
                  <strong>{group}</strong>
                  <small title={first.path}>
                    <bdi>{first.path}</bdi>
                  </small>
                  <small>Same files, separate chats and tasks</small>
                </div>
              </div>
              {refs.filter((ref) => !ref.server).map((ref) => item(ref, group))}
              {addLocal && local && (
                <button data-project onClick={() => run(local)}>
                  <LaptopMinimal />
                  <span className="spaceName grow">
                    <strong>Only me</strong>
                    <small>Open on this computer</small>
                  </span>
                </button>
              )}
              {refs.filter((ref) => ref.server).map((ref) => item(ref, group))}
            </section>
          );
        }
        return (
          <div
            className="projectMenu"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") Q("");
              if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
                e.preventDefault();
                e.currentTarget
                  .querySelector<HTMLButtonElement>(
                    !query.trim()
                      ? '.profileRows button[data-project][aria-current="true"]'
                      : ".profileRows button[data-project]",
                  )
                  ?.click();
              } else arrowNavigation(e);
            }}
          >
            <label className="row">
              <Search />
              <input
                placeholder="Find a project"
                aria-label="Find a project"
                value={query}
                onChange={(e) => Q(e.target.value)}
              />
            </label>
            <div className="profileRows">
              {folderRows(same, !!offerLocal)}
              {variants && others.length > 0 && (
                <div className="profileHeading">Other projects</div>
              )}
              {[...groups.values()].map((refs) => folderRows(refs))}
              {servers && shown > 0 ? (
                <AvailableProjects
                  key={shown}
                  items={items}
                  query={query}
                  empty={!matches.length && !offerLocal}
                  open={(target) => run(() => servers(target))}
                />
              ) : (
                !matches.length && !offerLocal && <p>No matching projects.</p>
              )}
            </div>
            {servers && (
              <button onClick={() => run(servers)}>
                <Server />
                Server projects<small>Find or share</small>
              </button>
            )}
            <button onClick={() => run(more)}>
              <Plus />
              More projects<small>Open, clone or create</small>
            </button>
          </div>
        );
      }}
    </Pop>
  );
}
function commandIcon(name: string) {
  const icons: [RegExp, typeof Copy][] = [
    [/^Copy/, Copy],
    [/attach/i, Paperclip],
    [/folder/i, FolderOpen],
    [/external/i, ExternalLink],
    [/review|preview|hide/i, Eye],
    [/chat|message/i, MessageSquare],
    [/pin /i, Pin],
    [/favorite/i, Star],
    [/archive/i, Archive],
    [/delete|close/i, Trash2],
    [/suspend/i, CirclePause],
    [/task|select/i, ListChecks],
    [/edit|rename|notes/i, Pencil],
    [/files/i, FileCode2],
    [/settings/i, Settings],
    [/workspace|branch/i, GitBranch],
    [/new /i, Plus],
  ];
  return icons.find(([pattern]) => pattern.test(name))?.[1] || ArrowRight;
}
function menuGroup(name: string) {
  return /^(Close|Archive|Delete|Suspend)/.test(name)
    ? 3
    : /^(Copy|Open externally|Show in folder)/.test(name)
      ? 2
      : /^(Pin|Unpin|Hide|Add favorite|Remove favorite|Move to|Select|Deselect|Revision notes)/.test(
            name,
          )
        ? 1
        : 0;
}
type MenuEvent = MouseEvent | globalThis.MouseEvent;
export const RightClick = createContext<
  (event: MenuEvent, actions: Action[]) => void
>(() => {});
export function Menus({
  children,
  fail,
}: {
  children: ReactNode;
  fail: (e: unknown) => void;
}) {
  const [menu, set] = useState<{ x: number; y: number; items: Action[] }>();
  const ref = useRef<HTMLDivElement>(null);
  const [group, sub] = useState("");
  const actions = useMemo(() => {
    const list = [...(menu?.items || [])].sort(
      (a, b) => menuGroup(a.name) - menuGroup(b.name),
    );
    const children = (name: string) =>
      list.filter((a) => a.name.startsWith(name + " "));
    if (group) return [{ name: "Back", run: () => {} }, ...children(group)];
    return list.flatMap((a) => {
      const key = ["Copy", "Move to"].find((k) => a.name.startsWith(k + " "));
      if (!key || children(key).length < 2) return [a];
      return a === children(key)[0] ? [{ name: key, run: () => {} }] : [];
    });
  }, [menu, group]);
  useLayoutEffect(() => {
    if (!menu) return;
    const el = ref.current!;
    el.showPopover();
    el.style.left =
      Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top =
      Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 8)) + "px";
    el.querySelector("button")?.focus();
    return () => {
      if (el.matches(":popover-open")) el.hidePopover();
    };
  }, [menu, group]);
  return (
    <RightClick.Provider
      value={(e, items) => {
        if (
          e.shiftKey ||
          e.defaultPrevented ||
          !items.length ||
          (e.target as HTMLElement).closest(
            "a,input,textarea,video,audio,[contenteditable=true],pre,.xterm",
          ) ||
          window.getSelection()?.toString()
        )
          return;
        e.preventDefault();
        const img = (e.target as HTMLElement).closest("img");
        if (img)
          items = [...items, { name: "Copy image", run: () => copyImage(img) }];
        sub("");
        set({ x: e.clientX, y: e.clientY, items });
      }}
    >
      {children}
      <div
        ref={ref}
        popover="auto"
        role="menu"
        className="shedPop contextActions"
        onKeyDown={(e) => {
          if (group && ["ArrowLeft", "Escape"].includes(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            sub("");
            return;
          }
          if (
            e.key === "ArrowRight" &&
            (e.target as HTMLElement).hasAttribute("aria-haspopup")
          ) {
            (e.target as HTMLElement).click();
            return;
          }
          const btns = Array.from(e.currentTarget.querySelectorAll("button"));
          if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
            e.preventDefault();
            const index = btns.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            btns[
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? btns.length - 1
                  : (index + (e.key === "ArrowUp" ? -1 : 1) + btns.length) %
                    btns.length
            ]?.focus();
          }
        }}
      >
        {actions.map((a, i) => {
          const nested = ["Copy", "Move to"].includes(a.name);
          const Icon = a.name === "Back" ? ChevronLeft : commandIcon(a.name);
          return (
            <button
              role="menuitem"
              key={a.name}
              aria-haspopup={nested ? "menu" : undefined}
              className={
                (i && menuGroup(a.name) !== menuGroup(actions[i - 1].name)
                  ? "menuBreak "
                  : "") + (menuGroup(a.name) === 3 ? "menuRisk" : "")
              }
              onClick={() => {
                if (nested || a.name === "Back") {
                  sub(nested ? a.name : "");
                  return;
                }
                set(undefined);
                Promise.resolve().then(a.run).catch(fail);
              }}
            >
              <Icon />
              <span>{a.name}</span>
              {nested ? <ChevronRight /> : a.key && <kbd>{a.key}</kbd>}
            </button>
          );
        })}
        <small>Shift + right-click for system menu</small>
      </div>
    </RightClick.Provider>
  );
}
function copyImage(img: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext("2d")?.drawImage(img, 0, 0);
  const png = new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(Error("Image copy failed")),
    ),
  );
  return navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
export function Commands({
  actions,
  close,
}: {
  actions: Action[];
  close: () => void;
}) {
  const [q, Q] = useState(""),
    [index, I] = useState(0);
  const items = actions.filter((a) =>
    searchText(a.name + " " + (a.key || ""), q),
  );
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest" });
  }, [index]);
  function select(a: Action) {
    close();
    a.run();
  }
  return (
    <div className="commands">
      <label className="row">
        <Command />
        <input
          autoFocus
          placeholder="Find a command"
          value={q}
          onChange={(e) => {
            Q(e.target.value);
            I(0);
          }}
          onKeyDown={(e) => {
            if (!items.length) return;
            if (e.key === "Enter") select(items[index]);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              I(
                (index + (e.key === "ArrowUp" ? -1 : 1) + items.length) %
                  items.length,
              );
            }
          }}
        />
      </label>
      <div>
        {items.map((a, i) => (
          <button
            key={a.name}
            ref={i === index ? active : null}
            aria-pressed={i === index}
            onClick={() => select(a)}
          >
            {a.name}
            {a.key && <kbd>{a.key}</kbd>}
          </button>
        ))}
        {!items.length && <p>No commands found</p>}
      </div>
    </div>
  );
}
export function FindBar({ close }: { close: () => void }) {
  const [query, Q] = useState(""),
    [found, F] = useState(true);
  const input = useRef<HTMLInputElement>(null);
  function find(next: string, back = false) {
    const el = input.current!;
    const start = el.selectionStart,
      end = el.selectionEnd;
    const ok =
      !next ||
      (
        window as unknown as Window & {
          find: (
            q: string,
            match: boolean,
            back: boolean,
            wrap: boolean,
          ) => boolean;
        }
      ).find(next, false, back, true);
    el.focus({ preventScroll: true });
    el.setSelectionRange(start, end);
    F(ok);
  }
  return (
    <div
      className="findBar row"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") close();
        if (e.key === "Enter") find(query, e.shiftKey);
      }}
    >
      <Search />
      <input
        autoFocus
        ref={input}
        aria-label="Find on page"
        value={query}
        onChange={(e) => {
          Q(e.target.value);
          find(e.target.value);
        }}
      />
      {!found && <small>No match</small>}
      <button title="Previous match" onClick={() => find(query, true)}>
        <ChevronUp />
      </button>
      <button title="Next match" onClick={() => find(query)}>
        <ChevronDown />
      </button>
      <button title="Close find" onClick={close}>
        <X />
      </button>
    </div>
  );
}
