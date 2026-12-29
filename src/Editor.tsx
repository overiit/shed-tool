import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { get, set, del, getMany, setMany, keys } from "idb-keyval";
import { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import {
  CaseSensitive,
  ChevronRight,
  FilePlus,
  FoldVertical,
  FileText,
  FolderOpen,
  PanelLeft,
  Paperclip,
  Regex,
  RotateCcw,
  Save,
  Search,
  X,
} from "lucide-react";
import {
  EditorOpen,
  CodePreview,
  parseReference,
  type CodeMemory,
} from "./code";
import { type Attachment, Gallery, kind, draggableFile } from "./media";
import { call, type Repo, leaf } from "./native";
import { FileTree, type TreeMemory } from "./file-tree";
import { FileActivity } from "./FileActivity";
import { matchesFile, RepoFiles } from "./files";
import { FilePrefs, visibleFile } from "./search";
import { assetId, useMetadata } from "./asset-meta";
import { confirmAction } from "./confirm";
export { EditorOpen };

export type EditorLocation = {
  path: string;
  line?: number;
  column?: number;
  size?: number;
};
type Capture = { current: (() => EditorLocation | undefined) | null };
type Hit = EditorLocation & {
  offset?: number;
  text?: string;
};
type Target = Hit & { root: string; search?: boolean };
const visited = new WeakSet<Target>();
type Results = {
  hits: Hit[];
  limited: boolean;
  skipped: number;
  scanned: number;
  stamp: string | null;
};
type ExplorerMemory = {
  content: boolean;
  query: string;
  filter: string;
  folder: string;
  scope: string;
  regex: boolean;
  sensitive: boolean;
  tree: TreeMemory;
  editors: Map<string, CodeMemory>;
};
const workspaces = new Map<string, ExplorerMemory>();
const recent = new Map<string, Results>();
const searchScroll = new WeakMap<Results, number>();
function remember(root: string): ExplorerMemory {
  const saved = workspaces.get(root);
  if (saved) return saved;
  if (workspaces.size >= 12) workspaces.delete(workspaces.keys().next().value!);
  const state = {
    content: false,
    query: "",
    filter: "",
    folder: "",
    scope: "",
    regex: false,
    sensitive: false,
    tree: { top: 0 },
    editors: new Map<string, CodeMemory>(),
  };
  workspaces.set(root, state);
  return state;
}
function useSearch(
  root: string,
  paths: string[],
  query: string,
  folder: string,
  sensitive: boolean,
  regex: boolean,
  active: boolean,
) {
  const key = JSON.stringify([root, query, folder, sensitive, regex]);
  const [generation, update] = useState(0);
  const [problem, fail] = useState("");
  const [, draw] = useState(0);
  const cached = recent.get(key);
  const stamp = useMemo(() => JSON.stringify(paths), [paths]);
  useEffect(() => {
    fail("");
    if (!active || !query) return;
    let live = true;
    const run = () => {
      const previous = recent.get(key);
      call<Results | { unchanged: true }>(
        "assets",
        root,
        previous ? "searchStamp" : "searchText",
        {
          paths,
          query,
          folder: folder ? folder + "/" : "",
          sensitive,
          regex,
          stamp: previous?.stamp,
        },
      )
        .then((result) => {
          if (!live) return;
          fail("");
          if ("unchanged" in result) return;
          if (recent.size >= 10) recent.delete(recent.keys().next().value!);
          recent.set(key, result);
          draw((n) => n + 1);
        })
        .catch((e) => {
          if (live && String(e) !== "Search superseded") fail(String(e));
        });
    };
    const timer = setTimeout(run, recent.has(key) ? 0 : 150);
    window.addEventListener("focus", run);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("focus", run);
    };
  }, [active, key, stamp, generation]);
  return { results: cached, problem, recheck: () => update((n) => n + 1) };
}
function snippet(hit: Hit) {
  const start = hit.offset ?? 0,
    end = start + (hit.size || 0),
    text = hit.text || "";
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}
type Buffer = { text: string; original: string };
const drafts = new Map<string, Buffer>();
const writing = new Map<string, Promise<void>>();
const savePositions = new Set<() => void>();
const draftKey = (root: string, path: string) =>
  "editor:" + JSON.stringify([root, path]);
export async function hasEditorDraft(root: string) {
  const prefix = draftKey(root, "").slice(0, -3);
  const matches = (key: unknown) =>
    typeof key === "string" && key.startsWith(prefix);
  return [...drafts.keys()].some(matches) || (await keys()).some(matches);
}
export async function flushDrafts() {
  for (const save of savePositions) save();
  await Promise.all(writing.values());
  if (drafts.size) await setMany([...drafts]);
}
const normalize = (text: string) => text.replace(/\r\n?/g, "\n");
function endings(text: string, original: string) {
  const separators = original.match(/\r\n?|\n/g) || [];
  let i = 0;
  return text.replace(/\n/g, () => separators[i++] || separators[0] || "\n");
}
export function useEditorNavigation(
  root: string,
  go: (to?: EditorLocation) => void,
) {
  const captureRef = useRef<Capture["current"]>(null);
  const capture = useCallback(() => captureRef.current?.(), []);
  const restore = useCallback((root: string, to?: EditorLocation) => {
    if (to) select({ ...to, root });
  }, []);
  const [target, select] = useState<Target>();
  const latest = useRef(go);
  latest.current = go;
  const open = useCallback(
    (path: string, line?: number) => {
      const ref = parseReference(path);
      const normalized = root.replaceAll("\\", "/") + "/";
      const relative = ref.path
        .toLowerCase()
        .startsWith(normalized.toLowerCase())
        ? ref.path.slice(normalized.length)
        : ref.path.replace(/^\.\//, "");
      const location = { path: relative, line: line || ref.line };
      select({ root, ...location });
      latest.current(location);
    },
    [root],
  );
  const search = useCallback(() => {
    const text = window.getSelection()?.toString().slice(0, 200).split("\n")[0];
    select({ root, path: "", search: true, text });
    latest.current();
  }, [root]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "f" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        e.stopPropagation();
        search();
      }
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [search]);
  return {
    open,
    target: target?.root === root ? target : undefined,
    search,
    capture,
    captureRef,
    restore,
  };
}
function Source({
  activeView,
  refreshing,
  editors,
  root,
  hit,
  dirty,
  copy,
  refresh,
}: {
  activeView: { current: EditorView | undefined };
  refreshing: boolean;
  editors: Map<string, CodeMemory>;
  refresh: () => void;
  root: string;
  hit: Hit;
  dirty: (changed: boolean) => void;
  copy: (text: string) => void;
}) {
  const path = hit.path,
    key = draftKey(root, path);
  const [buffer, load] = useState<Buffer>(),
    [generation, reset] = useState(0),
    [saving, busy] = useState(false),
    [error, fail] = useState(""),
    [line, position] = useState("");
  const ref = useRef<EditorView | undefined>(undefined),
    current = useRef<Buffer | undefined>(undefined);
  const consumed = useRef<Hit | undefined>(undefined);
  const previous = useRef<ReturnType<typeof viewPosition>>(undefined);
  function viewPosition() {
    const view = ref.current;
    if (!view) return;
    const point = (at: number) => {
      const row = view.state.doc.lineAt(at);
      return { line: row.number, column: at - row.from };
    };
    const { anchor, head } = view.state.selection.main;
    return {
      focused: view.hasFocus,
      anchor: point(anchor),
      head: point(head),
      top: view.scrollDOM.scrollTop,
      left: view.scrollDOM.scrollLeft,
    };
  }
  function replaceView() {
    previous.current = viewPosition();
    editors.delete(path);
    reset((n) => n + 1);
  }
  const savingNow = useRef(false);
  const firstView = useRef(!editors.has(path));
  const memory = useMemo(() => {
    const state = editors.get(path) ?? {};
    editors.set(path, state);
    return state;
  }, [generation, path, editors]);
  const changed = !!buffer && buffer.text !== normalize(buffer.original);
  const update = useRef(dirty);
  update.current = dirty;
  const recheck = useRef<() => void>(() => {});
  const wasBusy = useRef(refreshing);
  useEffect(() => {
    let active = true;
    let version = 0;
    async function read(ticket: number) {
      await writing.get(key);
      if (!active || ticket !== version) return;
      if (!current.current) {
        const prior =
          drafts.get(key) || (await get<Buffer>(key).catch(() => undefined));
        if (!active || ticket !== version) return;
        if (prior) {
          load(prior);
          current.current = prior;
          update.current(true);
        }
      }
      const original = await call<string>("assets", root, "readText", { path });
      if (!active || version !== ticket || savingNow.current) return;
      const existing = current.current;
      if (existing && existing.original !== original) {
        if (existing.text !== normalize(existing.original)) {
          fail("The disk copy changed. Save your draft as a copy or reload.");
          return;
        }
        replaceView();
      }
      fail("");
      if (existing?.original === original) return;
      const next = { text: normalize(original), original };
      load(next);
      current.current = next;
    }
    const check = () => {
      const ticket = ++version;
      read(ticket).catch((e) => {
        if (active && version === ticket) fail(String(e));
      });
    };
    check();
    recheck.current = check;
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
    };
  }, [key]);
  useEffect(() => {
    if (wasBusy.current && !refreshing) recheck.current();
    wasBusy.current = refreshing;
  }, [refreshing]);
  useEffect(() => {
    if (!buffer) return;
    const flush = () => {
      const draft = drafts.get(key);
      if (draft)
        set(key, draft).catch(() =>
          fail("Draft kept in this window only. Save the file before closing."),
        );
    };
    const timer = setTimeout(flush, 450);
    return () => clearTimeout(timer);
  }, [key, buffer]);
  useEffect(
    () => () => {
      const draft = drafts.get(key);
      if (draft) set(key, draft).catch(() => {});
    },
    [key],
  );
  function change(text: string) {
    const value = { text, original: current.current!.original };
    current.current = value;
    load(value);
    const pending = text !== normalize(value.original);
    if (pending) drafts.set(key, value);
    else {
      drafts.delete(key);
      del(key).catch(() => {});
    }
    dirty(pending);
  }
  function save() {
    if (writing.has(key)) return;
    const running = write().finally(() => writing.delete(key));
    writing.set(key, running);
  }
  async function write() {
    const snapshot = current.current;
    if (
      !snapshot ||
      savingNow.current ||
      snapshot.text === normalize(snapshot.original)
    )
      return;
    savingNow.current = true;
    busy(true);
    try {
      const text = endings(snapshot.text, snapshot.original);
      await call("assets", root, "saveText", {
        path,
        text,
        original: snapshot.original,
      });
      const next = { original: text, text: current.current!.text };
      current.current = next;
      load(next);
      fail("");
      const pending = next.text !== snapshot.text;
      if (pending) {
        drafts.set(key, next);
        await set(key, next);
      } else {
        drafts.delete(key);
        await del(key);
      }
      dirty(drafts.has(key));
      refresh();
    } catch (e) {
      fail(String(e));
    } finally {
      savingNow.current = false;
      busy(false);
    }
  }
  async function reload() {
    if (
      changed &&
      !(await confirmAction(
        "Discard your draft of " + path + " and reload the disk copy?",
      ))
    )
      return;
    try {
      const original = await call<string>("assets", root, "readText", { path });
      const next = { original, text: normalize(original) };
      drafts.delete(key);
      await del(key);
      current.current = next;
      load(next);
      dirty(false);
      fail("");
      replaceView();
    } catch (e) {
      fail(String(e));
    }
  }
  const loaded = !!buffer;
  useLayoutEffect(() => {
    const view = ref.current;
    if (!view) return;
    const storage = "shed.position." + key;
    if (firstView.current && !hit.line)
      try {
        const saved = JSON.parse(localStorage.getItem(storage) || "null");
        if (
          saved &&
          saved.length === view.state.doc.length &&
          Number.isInteger(saved.anchor) &&
          Number.isInteger(saved.head)
        ) {
          view.dispatch({
            selection: { anchor: saved.anchor, head: saved.head },
            effects: EditorView.scrollIntoView(saved.head, { y: "center" }),
          });
        }
      } catch {}
    firstView.current = false;
    const persist = () => {
      if (editors.get(path) !== memory) return;
      const { anchor, head } = view.state.selection.main;
      try {
        localStorage.setItem(
          storage,
          JSON.stringify({ anchor, head, length: view.state.doc.length }),
        );
      } catch {}
    };
    const moved = () => {
      const at = view.state.selection.main.head,
        row = view.state.doc.lineAt(at);
      position("Ln " + row.number + ", Col " + (1 + at - row.from));
      persist();
    };
    savePositions.add(persist);
    view.dom.addEventListener("keyup", moved);
    view.dom.addEventListener("mouseup", moved);
    window.addEventListener("pagehide", persist);
    return () => {
      persist();
      savePositions.delete(persist);
      window.removeEventListener("pagehide", persist);
      view.dom.removeEventListener("keyup", moved);
      view.dom.removeEventListener("mouseup", moved);
    };
  }, [generation, loaded]);
  useLayoutEffect(() => {
    const view = ref.current;
    if (!view) return;
    const saved = previous.current;
    previous.current = undefined;
    if (!hit.line || consumed.current === hit) {
      if (!saved) return;
      const doc = view.state.doc;
      const offset = (point: typeof saved.anchor) => {
        const row = doc.line(Math.min(point.line, doc.lines));
        return Math.min(row.to, row.from + point.column);
      };
      view.dispatch({
        selection: { anchor: offset(saved.anchor), head: offset(saved.head) },
      });
      if (saved.focused && document.activeElement === document.body)
        view.focus();
      const frame = requestAnimationFrame(() =>
        view.scrollDOM.scrollTo(saved.left, saved.top),
      );
      return () => cancelAnimationFrame(frame);
    }
    consumed.current = hit;
    const row = view.state.doc.line(
      Math.min(view.state.doc.lines, Math.max(hit.line, 1)),
    );
    const from = Math.min(row.to, row.from + (hit.column || 0));
    view.dispatch({
      selection: {
        anchor: from,
        head: Math.min(view.state.doc.length, from + (hit.size || 0)),
      },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    view.focus();
  }, [hit, loaded, generation]);
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.shiftKey ||
        !ref.current ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        e.stopPropagation();
        openSearchPanel(ref.current);
      }
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        e.stopPropagation();
        save();
      }
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  });
  return (
    <>
      <div className="sourceTools row">
        <small className="grow">
          {saving
            ? "Saving..."
            : changed
              ? "Unsaved draft"
              : error
                ? "Disk check needed"
                : buffer
                  ? "Saved on disk"
                  : ""}
        </small>
        <button
          title="Find in file (Ctrl+F)"
          disabled={!buffer}
          onClick={() => ref.current && openSearchPanel(ref.current)}
        >
          <Search />
        </button>
        <button title="Reload from disk" disabled={saving} onClick={reload}>
          <RotateCcw />
        </button>
        <button
          disabled={!buffer || saving}
          onClick={() => buffer && copy(endings(buffer.text, buffer.original))}
        >
          Save a copy
        </button>
        <button
          title="Save file (Ctrl+S)"
          className="primary"
          disabled={!changed || saving}
          onClick={save}
        >
          <Save />
          Save
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {buffer ? (
        <CodePreview
          key={generation}
          memory={memory}
          jump={!!hit.line}
          path={path}
          text={buffer.text}
          change={change}
          save={save}
          onReady={(v) => {
            activeView.current = v;
            ref.current = v;
          }}
        />
      ) : (
        !error && <p>Loading file...</p>
      )}
      {buffer && (
        <small className="sourceStatus">
          {line} UTF-8 {buffer.original.includes("\r\n") ? "CRLF" : "LF"}
        </small>
      )}
    </>
  );
}
type Props = {
  onVisit?: (to: EditorLocation) => void;
  captureRef?: Capture;
  refreshing?: boolean;
  repo: Repo;
  files: Attachment[];
  target?: Target;
  attach: (a: Attachment) => void;
  refresh: () => void;
};
export function Editor({
  onVisit,
  repo,
  files,
  target,
  attach,
  refresh,
  captureRef,
  refreshing = false,
}: Props) {
  const root = repo.root,
    storage = "shed.editor." + root;
  const memory = useMemo(() => remember(root), [root]);
  const [{ tabs, hit }, store] = useState<{ tabs: string[]; hit: Hit }>(() => {
    try {
      const state = JSON.parse(
        localStorage.getItem(storage) ||
          sessionStorage.getItem(storage) ||
          "[]",
      );
      const tabs = Array.isArray(state) ? state : state.tabs;
      if (Array.isArray(tabs) && tabs.every((t) => typeof t === "string"))
        return {
          tabs,
          hit: {
            path: tabs.includes(state.active) ? state.active : tabs[0] || "",
          },
        };
    } catch {}
    return { tabs: [], hit: { path: "" } };
  });
  const [dirty, mark] = useState(
      () => new Set(tabs.filter((t) => drafts.has(draftKey(root, t)))),
    ),
    [folder, pick] = useState(memory.folder),
    [scope, setScope] = useState(memory.scope),
    [content, mode] = useState(memory.content),
    [filename, filterName] = useState(memory.filter),
    [needle, filterText] = useState(memory.query),
    [regex, toggleRegex] = useState(memory.regex),
    [sensitive, toggleCase] = useState(memory.sensitive),
    [error, fail] = useState(""),
    [visible, expand] = useState(true),
    [treeKey, rebuild] = useState(0),
    [create, begin] = useState<{ path: string; text: string }>();
  const touched = useRef(new Set<string>());
  useEffect(() => {
    let active = true;
    if (tabs.length)
      getMany<Buffer>(tabs.map((t) => draftKey(root, t)))
        .then((values) => {
          if (active)
            mark((old) => {
              const next = new Set(old);
              tabs.forEach((tab, i) => {
                if (values[i] && !touched.current.has(tab)) next.add(tab);
              });
              return next;
            });
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [root]);
  const query = content ? needle : filename,
    filter = content ? filterText : filterName;
  useLayoutEffect(() => {
    Object.assign(memory, {
      folder,
      scope,
      content,
      query: needle,
      filter: filename,
      regex,
      sensitive,
    });
  }, [memory, folder, scope, content, needle, filename, regex, sensitive]);
  const input = useRef<HTMLInputElement>(null),
    pane = useRef<HTMLElement>(null);
  const prefs = useContext(FilePrefs),
    { data } = useMetadata(useContext(RepoFiles).scope || "");
  const indexed = useMemo(
    () =>
      new Map(
        files.filter((a) => !a.file && a.source).map((a) => [a.source!, a]),
      ),
    [files],
  );
  const all = useMemo(
    () => [...indexed.values()].filter((a) => visibleFile(a.source!, prefs)),
    [indexed, prefs],
  );
  const paths = useMemo(() => all.map((a) => a.source!), [all]);
  const { results, problem, recheck } = useSearch(
    root,
    paths,
    needle,
    scope,
    sensitive,
    regex,
    content,
  );
  const searchList = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (results && searchList.current)
      searchList.current.scrollTop = searchScroll.get(results) ?? 0;
  }, [results, content, visible]);
  const path = hit.path,
    file = indexed.get(path);
  const activeView = useRef<EditorView | undefined>(undefined),
    busyBefore = useRef(refreshing);
  useEffect(() => {
    if (busyBefore.current && !refreshing) recheck();
    busyBefore.current = refreshing;
  }, [refreshing]);
  useLayoutEffect(() => {
    if (!captureRef) return;
    captureRef.current = () => {
      if (!path) return;
      const state = activeView.current?.state;
      if (!state) return { path };
      const { from, to } = state.selection.main,
        row = state.doc.lineAt(from);
      return {
        path,
        line: row.number,
        column: from - row.from,
        size: to - from,
      };
    };
    return () => {
      captureRef.current = null;
    };
  }, [captureRef, path]);
  const matches = useMemo(
    () =>
      !filename
        ? all
        : all.filter((f) => matchesFile(f, filename, data.get(assetId(f)))),
    [all, filename, data],
  );
  function search(folder: string) {
    mode(true);
    setScope(folder);
    expand(true);
    requestAnimationFrame(() => input.current?.select());
  }
  function newFile(path: string) {
    if ((pane.current?.offsetWidth || 900) <= 680) expand(false);
    begin({ path, text: "" });
  }
  function visit(next: Hit, explicit = true) {
    if (explicit)
      onVisit?.({
        path: next.path,
        line: next.line,
        column: next.column,
        size: next.size,
      });
    store((old) => ({
      hit: { ...next },
      tabs: old.tabs.includes(next.path) ? old.tabs : [...old.tabs, next.path],
    }));
    if ((pane.current?.offsetWidth || 900) < 680) expand(false);
  }
  useEffect(() => {
    try {
      localStorage.setItem(storage, JSON.stringify({ tabs, active: path }));
      sessionStorage.removeItem(storage);
    } catch {}
  }, [path, tabs, storage]);
  useEffect(() => {
    if (!target || visited.has(target)) return;
    visited.add(target);
    if (target.search) {
      search("");
      if (target.text) filterText(target.text);
    } else if (!target.path || target.path.endsWith("/")) {
      mode(false);
      filterName("");
      const path = target.path.replace(/\/$/, "");
      pick(path);
      const expanded = memory.tree.expanded ?? new Set<string>();
      path.split("/").forEach((_, i) =>
        expanded.add(
          path
            .split("/")
            .slice(0, i + 1)
            .join("/"),
        ),
      );
      memory.tree.expanded = expanded;
      rebuild((n) => n + 1);
      expand(true);
    } else visit(target, false);
  }, [target]);
  async function close(tab: string) {
    const id = draftKey(root, tab);
    await writing.get(id);
    const pending = await get(id).catch(() => true);
    if (
      (pending || drafts.has(id)) &&
      !(await confirmAction("Discard unsaved edits to " + tab + "?"))
    )
      return;
    touched.current.add(tab);
    memory.editors.delete(tab);
    try {
      localStorage.removeItem("shed.position." + id);
    } catch {}
    drafts.delete(id);
    del(id).catch(() => fail("Unable to clear the saved draft."));
    store((old) => {
      const remaining = old.tabs.filter((t) => t !== tab);
      return {
        tabs: remaining,
        hit: old.hit.path === tab ? { path: remaining.at(-1) || "" } : old.hit,
      };
    });
    mark((old) => {
      const s = new Set(old);
      s.delete(tab);
      return s;
    });
  }
  useEffect(() => {
    if (!file || kind(file) !== "File") {
      const find = (e: KeyboardEvent) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          !e.shiftKey &&
          e.key.toLowerCase() === "f" &&
          !document.querySelector("dialog[open]")
        ) {
          e.preventDefault();
          expand(true);
          requestAnimationFrame(() => input.current?.focus());
        }
      };
      window.addEventListener("keydown", find);
      return () => window.removeEventListener("keydown", find);
    }
  }, [file]);
  return (
    <section
      className={"fileEditor grow" + (visible ? " withFiles" : "")}
      ref={pane}
    >
      {visible && (
        <aside>
          <header className="row">
            <button aria-pressed={!content} onClick={() => mode(false)}>
              <FolderOpen />
              Files
            </button>
            <button
              aria-pressed={content}
              title="Find in files (Ctrl+Shift+F)"
              onClick={() => search(scope)}
            >
              <Search />
              Search
            </button>
            <div className="grow" />
            {content && results && (
              <button
                title={
                  "Refresh search / " +
                  results.scanned +
                  " scanned, " +
                  results.skipped +
                  " skipped"
                }
                onClick={recheck}
              >
                <RotateCcw />
              </button>
            )}
            {!content && !filename && (
              <button
                title="Collapse all folders"
                onClick={() => {
                  memory.tree = { top: 0, expanded: new Set(), reveal: path };
                  pick("");
                  rebuild((n) => n + 1);
                }}
              >
                <FoldVertical />
              </button>
            )}
            <button
              title="New file"
              onClick={() => newFile(folder ? folder + "/" : "")}
            >
              <FilePlus />
            </button>
            <button title="Hide files" onClick={() => expand(false)}>
              <X />
            </button>
          </header>
          <label className="searchWell row">
            <input
              ref={input}
              aria-label={content ? "Search file contents" : "Find a file"}
              value={query}
              placeholder={content ? "Find in files" : "Filter by name or path"}
              onChange={(e) => filter(e.target.value)}
            />
            {content && (
              <>
                <button
                  title="Match case"
                  aria-pressed={sensitive}
                  onClick={() => toggleCase(!sensitive)}
                >
                  <CaseSensitive />
                </button>
                <button
                  title="Regular expression"
                  aria-pressed={regex}
                  onClick={() => toggleRegex(!regex)}
                >
                  <Regex />
                </button>
              </>
            )}
            {query && (
              <button title="Clear search" onClick={() => filter("")}>
                <X />
              </button>
            )}
          </label>
          {content && scope && (
            <button className="folderScope" onClick={() => setScope("")}>
              In {scope}
              <X />
            </button>
          )}
          {error && !create && <p role="alert">{error}</p>}
          {content ? (
            <div
              className="sourceList"
              key={query + scope}
              ref={searchList}
              onScroll={(e) => {
                if (results)
                  searchScroll.set(results, e.currentTarget.scrollTop);
              }}
            >
              {problem ? (
                <p role="alert">{problem}</p>
              ) : !query ? (
                <p>Search saved text across this workspace.</p>
              ) : results ? (
                <div className="searchSummary">
                  <small>
                    {results.hits.length}
                    {results.limited ? "+" : ""} matching{" "}
                    {results.hits.length === 1 ? "line" : "lines"}
                  </small>
                </div>
              ) : (
                <p>Searching...</p>
              )}
              {results?.hits.map((row, i) => {
                const item = indexed.get(row.path);
                if (!item) return null;
                const header = results.hits[i - 1]?.path !== row.path;
                return (
                  <button
                    key={row.path + ":" + row.line}
                    {...draggableFile(item)}
                    title={row.path + ":" + row.line}
                    aria-pressed={row.path === path && row.line === hit.line}
                    onClick={() => visit(row)}
                  >
                    {header && <strong>{row.path}</strong>}
                    <span>
                      <small>{row.line}</small>
                      {snippet(row)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <FileTree
              key={filename + ":" + treeKey}
              memory={memory.tree}
              query={filename}
              files={matches}
              repo={repo}
              path={path}
              select={pick}
              visit={(path) => visit({ path })}
              attach={attach}
              search={search}
              create={newFile}
            />
          )}
        </aside>
      )}
      <main>
        <header className="row">
          {!visible && (
            <button title="Show files" onClick={() => expand(true)}>
              <PanelLeft />
            </button>
          )}
          <div className="sourceTabs row grow">
            {tabs.map((t) => (
              <div key={t} className="row" data-active={path === t}>
                <button title={t} onClick={() => visit({ path: t })}>
                  {dirty.has(t) && <i />}
                  {leaf(t)}
                </button>
                <button title={"Close " + t} onClick={() => close(t)}>
                  <X />
                </button>
              </div>
            ))}
          </div>
          <button
            title="Create file"
            onClick={() => begin({ path: "", text: "" })}
          >
            <FilePlus />
          </button>
        </header>
        {create && (
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await call("assets", root, "createText", create);
                refresh();
                recheck();
                begin(undefined);
                fail("");
                visit({ path: create.path }, false);
              } catch (e) {
                fail(String(e));
              }
            }}
          >
            <input
              autoFocus
              aria-label="New file path"
              placeholder="folder/name.gd"
              value={create.path}
              onChange={(e) =>
                begin({ ...create, path: e.target.value.replaceAll("\\", "/") })
              }
            />
            <button className="primary" disabled={!create.path}>
              Create
            </button>
            <button
              type="button"
              onClick={() => {
                begin(undefined);
                fail("");
              }}
            >
              Cancel
            </button>
          </form>
        )}
        {create && error && <p role="alert">{error}</p>}
        {path ? (
          <>
            <div className="sourcePath row">
              <ChevronRight />
              <span className="grow" title={path}>
                {path}
              </span>
              {file && (
                <button
                  title="Attach saved file to chat"
                  {...draggableFile(file)}
                  onClick={() => attach(file)}
                >
                  <Paperclip />
                </button>
              )}
              <button
                title="Show in folder"
                onClick={() =>
                  call("assets", root, "folder", { path }).catch((e) =>
                    fail(String(e)),
                  )
                }
              >
                <FolderOpen />
              </button>
            </div>
            <FileActivity key={path} path={path} />
            {file && kind(file) !== "File" ? (
              <Gallery key={path} items={[file]} attach={attach} />
            ) : (
              <Source
                key={path}
                activeView={activeView}
                refreshing={refreshing}
                editors={memory.editors}
                refresh={() => {
                  refresh();
                  recheck();
                }}
                root={root}
                hit={hit}
                copy={(text) => begin({ path, text })}
                dirty={(value) => {
                  touched.current.add(path);
                  mark((old) => {
                    if (old.has(path) === value) return old;
                    const s = new Set(old);
                    if (value) s.add(path);
                    else s.delete(path);
                    return s;
                  });
                }}
              />
            )}
          </>
        ) : (
          <div className="emptyEditor">
            <FileText />
            <strong>Choose a file</strong>
            <small>Ctrl+Shift+F searches this workspace.</small>
          </div>
        )}
      </main>
    </section>
  );
}
