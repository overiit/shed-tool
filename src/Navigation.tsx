import {
  type ProjectRef,
  projectLocation,
  projectName,
  describeProject,
} from "./projects";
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
import { activityLabel } from "./Activity";
import { leaf } from "./native";
import { Pop } from "./controls";
import { searchText } from "./search";
export type Action = { name: string; run: () => unknown; key?: string };
export function AgentMenu({
  projects,
  open,
}: {
  projects: Workspace[];
  open: (ws: Workspace, root: string, id: string) => Promise<void>;
}) {
  const host = document.getElementById("agentSlot");
  const running = projects.flatMap((ws) =>
    Array.from(ws.jobs, ([root, job]) => ({
      ws,
      root,
      message: job.message,
      live: true,
    })),
  );
  const finished = projects
    .flatMap((ws) =>
      Array.from(ws.results.values(), (r) => ({ ws, ...r, live: false })),
    )
    .sort((a, b) => b.message.at - a.message.at);
  if (!host || (!running.length && !finished.length)) return null;
  const summary = [
    running.length && running.length + " running",
    finished.length && finished.length + " finished",
  ]
    .filter(Boolean)
    .join(", ");
  return createPortal(
    <Pop
      cls="agentTrigger"
      title="Agent activity"
      label={
        <>
          <Activity />
          <strong aria-live="polite">{summary}</strong>
        </>
      }
    >
      {(close) => (
        <div className="agentMenu">
          <div className="row">
            <strong className="grow">Agent activity</strong>
            {finished.length > 0 && (
              <button
                onClick={() => {
                  if (!running.length) close();
                  for (const ws of projects) ws.results.clear();
                  projects[0].render();
                }}
              >
                Clear finished
              </button>
            )}
          </div>
          {[...running, ...finished].map(({ ws, root, message: m, live }) => {
            const ref = describeProject(ws);
            const chat = ws.p.chats.find((c) => c.id === m.thread);
            const event = m.events.findLast(
              (e) => !e.usage && e.type !== "update",
            );
            const state = live
              ? "Running"
              : m.state === "done"
                ? "Completed"
                : m.state === "failed"
                  ? "Failed"
                  : "Interrupted";
            const queued = chat?.queue?.length;
            return (
              <button
                key={m.id}
                title={root}
                onClick={() => {
                  close();
                  void open(ws, root, m.thread);
                }}
              >
                {live ? (
                  <Activity className="liveRun" />
                ) : m.state === "done" ? (
                  <Check />
                ) : (
                  <CircleAlert />
                )}
                <div className="grow">
                  <strong>
                    {projectName(ref)} / {m.branch}
                  </strong>
                  <div>{chat?.title || "Chat"}</div>
                  <small>
                    {projectLocation(ref)} / {m.author} / {state}
                    {live && queued ? " / " + queued + " queued" : ""}
                    {live && event ? " / " + activityLabel(event).label : ""}
                  </small>
                </div>
              </button>
            );
          })}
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
  servers?: () => void;
  compact?: boolean;
}) {
  const [query, Q] = useState("");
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
        ref.server ? "server team" : "local",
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
        "This computer local " +
          (/[\\/]/.test(query) ? current.path : leaf(current.path)),
        query,
      ));
  const variants = same.length > 1 || offerLocal;
  return (
    <Pop
      title="Switch project"
      onDismiss={() => Q("")}
      cls={compact ? "switcher compactProject" : "switcher"}
      label={
        <>
          {current?.server ? <Server /> : <LaptopMinimal />}
          <span className="currentProject" title={label + " / " + location}>
            <strong>{label}</strong>
            <small>{location}</small>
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
        function item(ref: ProjectRef) {
          const name = projectName(ref),
            place = projectLocation(ref);
          const duplicate = paths.get(identity(ref))!.size > 1;
          return (
            <button
              key={ref.id}
              title={name + " / " + place + "\n" + ref.path}
              aria-current={project === ref.id}
              onClick={() =>
                run(() => {
                  if (project !== ref.id) pick(ref.id);
                })
              }
            >
              {ref.server ? <Server /> : <LaptopMinimal />}
              <span className="grow">
                <strong>{name}</strong>
                <small>
                  {place}
                  {duplicate && " / " + ref.path}
                </small>
              </span>
              {projects.some((ws) => ws.id === ref.id && ws.jobs.size > 0) && (
                <Activity className="liveRun" aria-label="Agent running" />
              )}
              {project === ref.id && <Check />}
            </button>
          );
        }
        return (
          <div
            className="projectMenu"
            onKeyDown={(e) => {
              if (e.key === "Escape") Q("");
              const list = Array.from(
                e.currentTarget.querySelectorAll("input,button"),
              ) as HTMLElement[];
              const i = list.indexOf(e.target as HTMLElement);
              if (e.key === "Enter" && i === 0) {
                e.preventDefault();
                const first = e.currentTarget.querySelector<HTMLButtonElement>(
                  ".profileRows button",
                );
                first?.click();
              } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                list[
                  (i + (e.key === "ArrowUp" ? -1 : 1) + list.length) %
                    list.length
                ]?.focus();
              }
            }}
          >
            <label className="row">
              <Search />
              <input
                placeholder="Find recent projects"
                aria-label="Find recent projects"
                value={query}
                onChange={(e) => Q(e.target.value)}
              />
            </label>
            <div className="profileRows">
              {variants && (
                <div className="profileHeading">
                  Same folder <small>Separate chats and tasks</small>
                </div>
              )}
              {same.map(item)}
              {offerLocal && (
                <button onClick={() => run(local)}>
                  <LaptopMinimal />
                  <span>
                    Open on this computer
                    <small>Keep chats and tasks local</small>
                  </span>
                </button>
              )}
              {variants && others.length > 0 && (
                <div className="profileHeading">Other projects</div>
              )}
              {others.map(item)}
              {!matches.length && !offerLocal && (
                <p>No recent projects match.</p>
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
