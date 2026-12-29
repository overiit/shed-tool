import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  GitBranch,
  HardDrive,
  MessageSquare,
  Pin,
  Search,
  Users,
  X,
} from "lucide-react";
import { RightClick, type Action } from "./Navigation";
import type { Tree } from "./native";
import type { Workspace } from "./session";
import type { Chat } from "./state";
import { searchText } from "./search";

type Props = {
  previous?: React.ReactNode;
  ws: Workspace;
  trees: Tree[];
  home?: Tree;
  active: string;
  thread: string;
  remote: [string, { title: string; names: Set<string> }][];
  title: (tree: Tree) => string;
  open: (path: string, thread?: string) => void;
  hide: (path: string) => void;
  panel: (name: string, branch?: string) => void;
  actions: (t: Tree) => Action[];
};
export function focusWorkspaceSearch() {
  const target = document.querySelector<HTMLInputElement>(
    ".workspaceFilter input",
  );
  target?.focus();
  target?.select();
}
export function WorkspaceList({
  ws,
  previous,
  trees,
  active,
  thread,
  home,
  remote,
  title,
  open,
  hide,
  panel,
  actions,
}: Props) {
  const [query, filter] = useState("");
  const [chats, showChats] = useState(false);
  const [roving, setRoving] = useState("");
  const list = useRef<HTMLElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const menu = useContext(RightClick);
  const term = query.trim();
  const browsing = chats || !!term;
  const total = trees.length + remote.length;
  const pinned = (tree: Tree) =>
    tree !== home && ws.p.workspaceModes?.[tree.path] === "pinned";
  const label = (tree: Tree) =>
    tree === home ? "Main workspace" : title(tree);
  const matches = (name: string, branch: string) =>
    searchText(name + " " + branch, term, { title: name, branch });
  const local = chats
    ? []
    : trees.filter(
        (t) => !term || matches(label(t) + " " + title(t), t.branch),
      );
  const others = chats
    ? []
    : remote.filter(([branch, t]) => !term || matches(t.title, branch));
  const branchTrees = new Map(
    trees.map((t) => [t.branch || "detached-" + t.head.slice(0, 8), t]),
  );
  const topics = (browsing || total < 2 ? ws.p.chats : [])
    .flatMap((c) => {
      const tree = branchTrees.get(c.branch);
      if (!tree) return [];
      const working = ws.jobs.get(tree.path)?.message.thread === c.id;
      const queued = !!c.queue?.length;
      if (
        !working &&
        !queued &&
        (c.closed ||
          (!c.manualTitle &&
            c.title === "New chat" &&
            !c.draft &&
            !c.attachments.length))
      )
        return [];
      if (
        term &&
        !searchText(
          [c.title, chats ? label(tree) : "", chats ? c.branch : ""].join(" "),
          term,
          { chat: c.title, title: c.title, branch: c.branch },
        )
      )
        return [];
      return [{ tree, c, working, queued }];
    })
    .sort(
      (a, b) =>
        Number(b.working) - Number(a.working) ||
        Number(b.queued) - Number(a.queued),
    );
  const matchesCount =
    local.length + others.length + (browsing ? topics.length : 0);
  const toolbar = total > 1 || topics.length > 1 || browsing;
  const treeKey = (tree: Tree) => "tree:" + tree.path;
  const chatKey = (chat: Chat) => "chat:" + chat.id;
  const teamKey = (name: string) => "team:" + name;
  const keys = [
    ...local.map(treeKey),
    ...(browsing ? topics.map(({ c }) => chatKey(c)) : []),
    ...others.map(([branch]) => teamKey(branch)),
  ];
  const current = chats ? "chat:" + thread : "tree:" + active;
  const stop = keys.includes(roving)
    ? roving
    : keys.includes(current)
      ? current
      : keys[0];
  const tab = (key: string) => ({
    tabIndex: key === stop ? 0 : -1,
    onFocus: () => setRoving(key),
  });
  function rows() {
    return Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>(".branchrow") || [],
    );
  }
  function focus(row?: HTMLButtonElement) {
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  }
  function reset() {
    filter("");
    showChats(false);
    setRoving("");
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey
    )
      return;
    const target = event.target as HTMLElement;
    const input = target.tagName === "INPUT";
    if (event.key === "Escape" && browsing) {
      event.preventDefault();
      reset();
      focusWorkspaceSearch();
      return;
    }
    const items = rows();
    const at = items.indexOf(target as HTMLButtonElement);
    if (input && event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat && browsing) items[0]?.click();
      return;
    }
    if (!input && at < 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (at === 0 && event.key === "ArrowUp" && toolbar)
        return focusWorkspaceSearch();
      focus(
        items[
          input
            ? event.key === "ArrowDown"
              ? 0
              : items.length - 1
            : Math.max(
                0,
                Math.min(
                  items.length - 1,
                  at + (event.key === "ArrowDown" ? 1 : -1),
                ),
              )
        ],
      );
    } else if (!input && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      focus(items[event.key === "Home" ? 0 : items.length - 1]);
    } else if (
      !input &&
      event.key === "F10" &&
      event.shiftKey &&
      at < local.length
    ) {
      event.preventDefault();
      const bounds = target.getBoundingClientRect();
      target.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: bounds.left + 18,
          clientY: bounds.bottom,
        }),
      );
    }
  }
  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [term, chats]);
  useLayoutEffect(() => {
    if (!browsing && active)
      list.current
        ?.querySelector<HTMLElement>(".branchrow.here")
        ?.scrollIntoView({ block: "nearest" });
  }, [active, browsing]);
  const workspace = (t: Tree) => {
    const main = t === home;
    const index = trees.indexOf(t);
    const running = ws.jobs.has(t.path);
    const name = label(t);
    const branch = t.branch || "Detached";
    return (
      <button
        key={t.path}
        {...tab(treeKey(t))}
        aria-current={active === t.path ? "page" : undefined}
        className={"branchrow " + (active === t.path ? "here" : "")}
        onContextMenu={(e) => menu(e, actions(t))}
        onAuxClick={(e) => {
          if (e.button === 1 && !main) hide(t.path);
        }}
        title={
          name +
          " / " +
          branch +
          " / " +
          t.path +
          (index < 9 ? " (Ctrl+" + (index + 1) + ")" : "")
        }
        onClick={() => {
          reset();
          open(t.path);
        }}
      >
        {pinned(t) ? <Pin /> : <GitBranch />}
        <strong>
          {name}
          {term && !main && name !== branch && <small>{branch}</small>}
        </strong>
        {running ? (
          <small className="running">Working</small>
        ) : main ? (
          <small>{branch}</small>
        ) : null}
      </button>
    );
  };
  return (
    <section
      ref={list}
      className={"workspaceList" + (total > 5 ? " many" : "")}
      aria-label="Workspaces"
      onKeyDown={keyboard}
    >
      <div className="workspaceHeader">
        <div className="row">
          <span className="grow">
            Workspaces
            {toolbar && (
              <small aria-live="polite">
                {browsing ? matchesCount : total}
              </small>
            )}
          </span>
          {toolbar && (
            <button
              title="Open chats"
              aria-pressed={chats}
              onClick={() => {
                showChats(!chats);
                setRoving("");
                focusWorkspaceSearch();
              }}
            >
              <MessageSquare />
            </button>
          )}
          {previous}
          <button
            title="Workspace storage"
            onClick={() => panel("Workspace storage")}
          >
            <HardDrive />
          </button>
        </div>
        {toolbar && (
          <div className="workspaceFilter row">
            <Search />
            <input
              aria-label="Filter workspaces"
              aria-keyshortcuts="Control+Shift+K Meta+Shift+K"
              title="Find by title, branch or open chat (Ctrl+Shift+K)"
              placeholder={chats ? "Find open chat" : "Find workspace or chat"}
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => {
                filter(e.target.value);
                setRoving("");
              }}
            />
            {browsing && (
              <button
                title="Clear workspace filter"
                onClick={() => {
                  reset();
                  focusWorkspaceSearch();
                }}
              >
                <X />
              </button>
            )}
          </div>
        )}
        {!browsing && home && local.includes(home) && workspace(home)}
      </div>
      <div className="workspaceResults" ref={results}>
        {local.filter((t) => browsing || t !== home).map(workspace)}
        {browsing && topics.length > 0 && (
          <div className="listGroup">Open chats</div>
        )}
        {browsing &&
          topics.map(({ tree, c, working, queued }) => (
            <button
              key={chatKey(c)}
              {...tab(chatKey(c))}
              title={c.title + " / " + c.branch}
              className={
                "branchrow " +
                (thread === c.id && active === tree.path ? "here" : "")
              }
              onClick={() => {
                reset();
                open(tree.path, c.id);
              }}
            >
              <MessageSquare />
              <strong>
                {c.title}
                <small>{label(tree)}</small>
              </strong>
              {working ? (
                <small className="running">Working</small>
              ) : queued ? (
                <small>Queued</small>
              ) : null}
            </button>
          ))}
        {others.length > 0 && <div className="listGroup">Team workspaces</div>}
        {others.map(([name, t]) => (
          <button
            className="branchrow"
            key={teamKey(name)}
            {...tab(teamKey(name))}
            title={name + " / " + [...t.names].join(", ")}
            onClick={() => panel("Team work", name)}
          >
            <Users />
            <strong>{t.title}</strong>
            <small>{[...t.names][0]}</small>
          </button>
        ))}
        {browsing && !matchesCount && (
          <small className="noResults">
            {chats
              ? "No matching open chats."
              : "No visible workspaces or open chats match."}
          </small>
        )}
      </div>
    </section>
  );
}
