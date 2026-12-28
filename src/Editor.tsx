import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { get, set, del } from "idb-keyval";
import { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import {
  CaseSensitive,
  ChevronRight,
  FilePlus,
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
import { EditorOpen, CodePreview, parseReference } from "./code";
import {
  type Attachment,
  Gallery,
  FileIcon,
  kind,
  draggableFile,
} from "./media";
import { call, type Repo, leaf } from "./native";
import { folderIndex, Folders, collator } from "./folders";
import { matchesFile, RepoFiles } from "./files";
import { FilePrefs, visibleFile } from "./search";
import { assetId, useMetadata } from "./asset-meta";
import { confirmAction } from "./confirm";
export { EditorOpen };

type Hit = {
  path: string;
  line?: number;
  column?: number;
  size?: number;
  text?: string;
};
type Target = Hit & { root: string; search?: boolean };
const visited = new WeakSet<Target>();
type Results = {
  hits: Hit[];
  limited: boolean;
  skipped: number;
  scanned: number;
};
type Buffer = { text: string; original: string };
const drafts = new Map<string, Buffer>();
const normalize = (text: string) => text.replace(/\r\n?/g, "\n");
function endings(text: string, original: string) {
  const separators = original.match(/\r\n?|\n/g) || [];
  let i = 0;
  return text.replace(/\n/g, () => separators[i++] || separators[0] || "\n");
}
export function useEditorNavigation(root: string, go: () => void) {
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
      select({ root, path: relative, line: line || ref.line });
      latest.current();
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
  return { open, target: target?.root === root ? target : undefined, search };
}
function Source({
  root,
  hit,
  dirty,
  copy,
  refresh,
}: {
  refresh: () => void;
  root: string;
  hit: Hit;
  dirty: (changed: boolean) => void;
  copy: (text: string) => void;
}) {
  const path = hit.path,
    key = "editor:" + JSON.stringify([root, path]);
  const [buffer, load] = useState<Buffer>(),
    [generation, reset] = useState(0),
    [saving, busy] = useState(false),
    [error, fail] = useState(""),
    [line, position] = useState("");
  const ref = useRef<EditorView | undefined>(undefined),
    current = useRef<Buffer | undefined>(undefined);
  const savingNow = useRef(false);
  const changed = !!buffer && buffer.text !== normalize(buffer.original);
  const update = useRef(dirty);
  update.current = dirty;
  useEffect(() => {
    let active = true;
    async function read() {
      const prior =
        drafts.get(key) || (await get<Buffer>(key).catch(() => undefined));
      if (active && prior) {
        load(prior);
        current.current = prior;
        update.current(true);
      }
      const original = await call<string>("assets", root, "readText", { path });
      if (!active) return;
      if (prior) {
        if (prior.original !== original)
          fail("The disk copy changed. Save your draft as a copy or reload.");
      } else {
        const next = { text: normalize(original), original };
        load(next);
        current.current = next;
      }
    }
    read().catch((e) => {
      if (active) fail(String(e));
    });
    return () => {
      active = false;
    };
  }, [key]);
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
  async function save() {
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
      dirty(pending);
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
      reset(generation + 1);
    } catch (e) {
      fail(String(e));
    }
  }
  const loaded = !!buffer;
  useLayoutEffect(() => {
    const view = ref.current;
    if (!view || !hit.line) return;
    const row = view.state.doc.line(
      Math.min(view.state.doc.lines, Math.max(hit.line, 1)),
    );
    const from = Math.min(row.to, row.from + (hit.column || 0));
    view.dispatch({
      selection: {
        anchor: from,
        head: Math.min(row.to, from + (hit.size || 0)),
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
          path={path}
          text={buffer.text}
          change={change}
          save={save}
          onReady={(v) => {
            ref.current = v;
            if (v)
              v.dom.addEventListener("keyup", () => {
                const at = v.state.selection.main.head,
                  row = v.state.doc.lineAt(at);
                position("Ln " + row.number + ", Col " + (1 + at - row.from));
              });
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
  repo: Repo;
  files: Attachment[];
  target?: Target;
  attach: (a: Attachment) => void;
  refresh: () => void;
};
export function Editor({ repo, files, target, attach, refresh }: Props) {
  const root = repo.root,
    storage = "shed.editor." + root;
  const [tabs, store] = useState<string[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(storage) || "[]");
    } catch {
      return [];
    }
  });
  const [hit, select] = useState<Hit>({ path: tabs[0] || "" }),
    [dirty, mark] = useState(new Set<string>()),
    [folder, pick] = useState(""),
    [content, mode] = useState(false),
    [query, filter] = useState(""),
    [regex, toggleRegex] = useState(false),
    [sensitive, toggleCase] = useState(false),
    [results, show] = useState<Results>(),
    [error, fail] = useState(""),
    [visible, expand] = useState(true),
    [limit, more] = useState(120),
    [create, begin] = useState<{ path: string; text: string }>();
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
    () =>
      [...indexed.values()]
        .filter((a) => visibleFile(a.source!, prefs))
        .sort((a, b) => collator.compare(a.name, b.name)),
    [indexed, prefs],
  );
  const index = useMemo(() => folderIndex(all), [all]);
  const path = hit.path,
    file = indexed.get(path);
  const matches = useMemo(
    () =>
      content
        ? []
        : all.filter(
            (f) =>
              (!folder || f.source!.startsWith(folder + "/")) &&
              matchesFile(f, query, data.get(assetId(f))),
          ),
    [all, query, folder, data, content],
  );
  function visit(next: Hit) {
    select(next);
    store((old) => (old.includes(next.path) ? old : [...old, next.path]));
    if ((pane.current?.offsetWidth || 900) < 680) expand(false);
  }
  useEffect(() => {
    try {
      sessionStorage.setItem(
        storage,
        JSON.stringify(
          [path, ...tabs.filter((t) => t !== path)].filter(Boolean),
        ),
      );
    } catch {}
  }, [path, tabs, storage]);
  useEffect(() => {
    if (!target || visited.has(target)) return;
    visited.add(target);
    if (target.search) {
      mode(true);
      pick("");
      filter(target.text || "");
      expand(true);
      requestAnimationFrame(() => input.current?.focus());
    } else if (!target.path || target.path.endsWith("/")) {
      mode(false);
      filter("");
      pick(target.path.replace(/\/$/, ""));
      expand(true);
    } else visit(target);
  }, [target]);
  useEffect(() => {
    more(120);
    fail("");
    show(undefined);
    if (!content || !query) return;
    let active = true;
    const timer = setTimeout(
      () =>
        call<Results>("assets", root, "searchText", {
          query,
          folder: folder ? folder + "/" : "",
          sensitive,
          regex,
        })
          .then((r) => {
            if (active)
              show({
                ...r,
                hits: r.hits.filter((h) => visibleFile(h.path, prefs)),
              });
          })
          .catch((e) => {
            if (active) fail(String(e));
          }),
      300,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [content, root, folder, query, sensitive, regex, prefs]);
  async function close(tab: string) {
    const id = "editor:" + JSON.stringify([root, tab]);
    if (
      (dirty.has(tab) || drafts.has(id) || (await get(id).catch(() => true))) &&
      !(await confirmAction("Discard unsaved edits to " + tab + "?"))
    )
      return;
    drafts.delete(id);
    await del(id).catch(() => {});
    const rest = tabs.filter((x) => x !== tab);
    store(rest);
    mark((old) => {
      const s = new Set(old);
      s.delete(tab);
      return s;
    });
    if (path === tab) select({ path: rest.at(-1) || "" });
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
  const changed = useMemo(
    () => new Set(repo.changes.map((c) => c.path)),
    [repo.changes],
  );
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
              onClick={() => {
                mode(true);
                input.current?.focus();
              }}
            >
              <Search />
              Search
            </button>
            <div className="grow" />
            <button
              title="New file"
              onClick={() => {
                if ((pane.current?.offsetWidth || 900) < 680) expand(false);
                begin({ path: folder ? folder + "/" : "", text: "" });
              }}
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
          {!content && <Folders index={index} active={folder} choose={pick} />}
          {content && folder && (
            <button onClick={() => pick("")}>
              {folder}
              <X />
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="sourceList" key={query + folder + content}>
            {content ? (
              <>
                {!query ? (
                  <p>Search saved text across this workspace.</p>
                ) : results ? (
                  <p>
                    {results.hits.length}
                    {results.limited ? "+" : ""} matching{" "}
                    {results.hits.length === 1 ? "line" : "lines"} in{" "}
                    {results.scanned} scanned{" "}
                    {results.scanned === 1 ? "file" : "files"}.{" "}
                    {results.skipped} skipped.
                  </p>
                ) : (
                  !error && <p>Searching...</p>
                )}
                {results?.hits.map((row) => (
                  <button
                    key={row.path + ":" + row.line}
                    onClick={() => visit(row)}
                  >
                    <span>
                      {row.path}:{row.line}
                      <small>{row.text}</small>
                    </span>
                  </button>
                ))}
              </>
            ) : (
              <>
                {matches.slice(0, limit).map((a) => (
                  <button
                    key={a.source}
                    {...draggableFile(a)}
                    title={a.source}
                    aria-pressed={a.source === path}
                    onClick={() => visit({ path: a.source! })}
                  >
                    <FileIcon item={a} />
                    <span>
                      {a.name}
                      <small>{a.source}</small>
                    </span>
                    {changed.has(a.source!) && <i title="Changed" />}
                  </button>
                ))}
                {!matches.length && <p>No files match.</p>}
                {matches.length > limit && (
                  <button onClick={() => more(limit + 120)}>
                    Show more files
                  </button>
                )}
              </>
            )}
          </div>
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
                begin(undefined);
                fail("");
                visit({ path: create.path });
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
            {file && kind(file) !== "File" ? (
              <Gallery key={path} items={[file]} attach={attach} />
            ) : (
              <Source
                key={path}
                refresh={refresh}
                root={root}
                hit={hit}
                copy={(text) => begin({ path, text })}
                dirty={(value) =>
                  mark((old) => {
                    const s = new Set(old);
                    if (value) s.add(path);
                    else s.delete(path);
                    return s;
                  })
                }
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
