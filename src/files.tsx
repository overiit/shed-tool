import { FilePrefs, matchTerms, searchText, visibleFile } from "./search";
import { Folders, folderIndex, collator } from "./folders";
import { assetId, labels, useMetadata, type Details } from "./asset-meta";
import {
  createContext,
  useMemo,
  useContext,
  useState,
  useRef,
  useEffect,
} from "react";
import { BookOpenText, FolderOpen, Monitor, Search, X } from "lucide-react";
import type { SavedPrompt } from "./prompts";
import { AttachIcon } from "./chat-actions";
import { Pop } from "./controls";
import { confirmAction } from "./confirm";
import {
  kind,
  dropped,
  draggableFile,
  Gallery,
  PreviewImage,
  type Attachment,
} from "./media";
import { createPortal } from "react-dom";
export const RepoFiles = createContext<{
  activity?: ReturnType<typeof import("./FileActivity").indexActivity>;
  scope?: string;
  publishTags?: (title: string, body: string) => void;
  draft?: (s: string) => void;
  branch: string;
  items: (branch: string) => Attachment[];
  include: (branch: string, items: Attachment[]) => void;
  removeImports: (items: Set<Attachment>) => void;
}>({ branch: "", items: () => [], include: () => {}, removeImports: () => {} });
export function localFile(file: File): Attachment {
  let url: string | undefined;
  return {
    name: file.name,
    file,
    get url() {
      return (url ??= URL.createObjectURL(file));
    },
  };
}
export function documentSnapshot(
  title: string,
  body: string,
  lastModified = Date.now(),
) {
  return localFile(
    new File(
      [body],
      (title.replace(/[^\w -]/g, "_").slice(0, 80) || "Document") + ".md",
      { type: "text/markdown", lastModified },
    ),
  );
}
export function taskAttachment(row: import("./state").Entry): Attachment {
  const body = [row.title, row.body].filter(Boolean).join("\n\n");
  return {
    ...localFile(
      new File([body], "task-" + row.id + ".txt", { type: "text/plain" }),
    ),
    task: { id: row.id, title: row.title, creator: row.creator, body },
  };
}
export function promptAttachment(prompt: SavedPrompt): Attachment {
  const name = prompt.title.replace(/[\\/:*?"<>|]/g, "-") + ".prompt.txt";
  const item = localFile(new File([prompt.body], name, { type: "text/plain" }));
  item.prompt = { ...prompt };
  return item;
}
export function folderReference(path: string, count: number): Attachment {
  const source = path.replaceAll("\\", "/").replace(/\/+$/, "") + "/";
  return {
    name: source.split("/").at(-2) + "/",
    source,
    url:
      "data:text/plain;charset=utf-8," +
      encodeURIComponent(source + "\n" + count + " indexed files"),
    folder: true,
  };
}
export function sameFile(a: Attachment, b: Attachment) {
  if (a === b) return true;
  if (a.task || b.task) return a.task?.id === b.task?.id;
  if (a.prompt || b.prompt)
    return (
      a.prompt?.title === b.prompt?.title && a.prompt?.body === b.prompt?.body
    );
  if (
    !!a.folder !== !!b.folder ||
    a.mark?.label !== b.mark?.label ||
    a.mark?.x !== b.mark?.x ||
    a.mark?.y !== b.mark?.y ||
    a.mark?.time !== b.mark?.time ||
    a.mark?.part !== b.mark?.part ||
    a.mark?.object?.digest !== b.mark?.object?.digest ||
    a.mark?.object?.path !== b.mark?.object?.path ||
    a.mark?.object?.instance !== b.mark?.object?.instance ||
    a.mark?.note !== b.mark?.note
  )
    return false;
  if (a.file || b.file) {
    if (!a.file || !b.file) return false;
    return (
      a.file === b.file ||
      (a.source === b.source &&
        a.file.name === b.file.name &&
        a.file.size === b.file.size &&
        a.file.lastModified === b.file.lastModified &&
        a.file.type === b.file.type &&
        a.file.webkitRelativePath === b.file.webkitRelativePath)
    );
  }
  if (a.source || b.source) {
    if (a.source?.replaceAll("\\", "/") !== b.source?.replaceAll("\\", "/"))
      return false;
    return !!a.folder || a.url === b.url;
  }
  return !!a.url && a.url === b.url && a.name === b.name;
}
export function addFiles(target: Attachment[], ...items: Attachment[]) {
  const before = target.length;
  for (const item of items)
    if (!target.some((existing) => sameFile(existing, item))) target.push(item);
  return target.length - before;
}
let activeDrop: HTMLElement | undefined;
function clearDrop() {
  activeDrop?.classList.remove("fileOver");
  activeDrop = undefined;
  window.removeEventListener("blur", clearDrop);
  window.removeEventListener("dragend", clearDrop, true);
  window.removeEventListener("drop", clearDrop, true);
}
export function fileDrop(add: (items: Attachment[]) => void) {
  const accepts = (e: React.DragEvent<HTMLElement>) =>
    e.dataTransfer.types.some(
      (type) => type === "Files" || type === "application/x-shed-file",
    ) &&
    (e.target as HTMLElement).closest("dialog") ===
      e.currentTarget.closest("dialog");
  return {
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (!accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      if (activeDrop === e.currentTarget) return;
      clearDrop();
      activeDrop = e.currentTarget;
      window.addEventListener("blur", clearDrop);
      window.addEventListener("dragend", clearDrop, true);
      window.addEventListener("drop", clearDrop, true);
      e.currentTarget.classList.add("fileOver");
    },
    onDragLeave: (e: React.DragEvent<HTMLElement>) => {
      if (
        activeDrop === e.currentTarget &&
        (!(e.relatedTarget instanceof Node) ||
          !e.currentTarget.contains(e.relatedTarget))
      )
        clearDrop();
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      if (!accepts(e)) return;
      const batch: Attachment[] = [];
      dropped(
        e,
        (a) => batch.push(a),
        (files) => batch.push(...Array.from(files, localFile)),
      );
      if (batch.length) add(batch);
    },
  };
}
export function matchesFile(a: Attachment, query: string, meta?: Details) {
  if (!query.trim()) return true;
  const path = (a.source || a.name).toLowerCase(),
    name = a.name.toLowerCase(),
    text = [path, name, kind(a), ...labels(meta)].join(" ");
  return matchTerms(query, (q) => {
    const at = q.indexOf(":"),
      key = q.slice(0, at),
      v = at >= 0 ? q.slice(at + 1).replace(/^"([^"]*)"$/, "$1") : "";
    if (v && key === "tag") return meta?.tags.some((t) => searchText(t, v));
    if (v && key === "attr")
      return (
        meta &&
        Object.entries(meta.attributes).some(([k, x]) =>
          searchText(k + "=" + x, v),
        )
      );
    if (v && key === "name") return searchText(name, v);
    if (v && key === "type")
      return (
        kind(a).toLowerCase().startsWith(v) ||
        name.endsWith("." + v.replace(/^\./, ""))
      );
    if (v && key === "path") return searchText(path, v);
    if (v && key === "ext") return name.endsWith("." + v.replace(/^\./, ""));
    return searchText(text, q);
  });
}
function Picker({
  items,
  branch,
  close,
  add,
}: {
  items: Attachment[];
  branch: string;
  close: () => void;
  add: (a: Attachment[]) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, Q] = useState(""),
    [picked, P] = useState<Attachment[]>([]);
  const repo = useContext(RepoFiles);
  const prefs = useContext(FilePrefs);
  const [snapshot, update] = useState(items),
    [importsOnly, showImports] = useState(false),
    [limit, more] = useState(100);
  const [folder, choose] = useState(""),
    [focus, inspect] = useState<Attachment>(),
    [showPreview, preview] = useState(false);
  const { data } = useMetadata(repo.scope || "");
  const imported = useMemo(() => snapshot.filter((a) => a.file), [snapshot]);
  const all = useMemo(
    () =>
      importsOnly
        ? imported
        : snapshot.filter((a) => visibleFile(a.source || a.name, prefs)),
    [snapshot, prefs, importsOnly, imported],
  );
  const index = useMemo(() => folderIndex(all), [all]);
  const list = useMemo(
    () =>
      all
        .filter(
          (a) =>
            (!folder || a.source?.startsWith(folder + "/")) &&
            (!q || matchesFile(a, q, data.get(assetId(a)))),
        )
        .sort((a, b) => collator.compare(a.name, b.name)),
    [all, folder, q, data],
  );
  const current = focus && list.includes(focus) ? focus : list[0];
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    more(100);
    scroll.current?.scrollTo(0, 0);
    preview(false);
  }, [q, folder, importsOnly]);
  function toggle(a: Attachment) {
    P(picked.includes(a) ? picked.filter((i) => i !== a) : [...picked, a]);
  }
  function drag(a: Attachment) {
    const files = draggableFile(a, picked.includes(a) ? picked : [a]);
    let timer: number | undefined;
    return {
      ...files,
      onDragStart: (e: React.DragEvent) => {
        files.onDragStart(e);
        const dialog = ref.current;
        if (!dialog || !document.querySelector(".composer")) return;
        timer = window.setTimeout(() => {
          if (!dialog.open) return;
          dialog.close();
          dialog.show();
          dialog.classList.add("fileDragging");
        }, 0);
      },
      onDragEnd: (e: React.DragEvent) => {
        clearTimeout(timer);
        files.onDragEnd();
        if (e.dataTransfer.dropEffect === "copy") {
          close();
          return;
        }
        const dialog = ref.current;
        if (dialog?.classList.contains("fileDragging")) {
          dialog.close();
          dialog.classList.remove("fileDragging");
          dialog.showModal();
        }
      },
    };
  }
  async function removeImports() {
    const removing = new Set(
      (picked.length ? picked : list).filter((a) => a.file),
    );
    if (
      !removing.size ||
      !(await confirmAction(
        "Remove " +
          removing.size +
          " imported " +
          (removing.size === 1 ? "file" : "files") +
          " from this workspace? Original files and existing attachments will be kept.",
      ))
    )
      return;
    repo.removeImports(removing);
    update(snapshot.filter((a) => !removing.has(a)));
    P([]);
    choose("");
    if (removing.size === imported.length) showImports(false);
  }
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector("input")?.focus();
  }, []);
  return createPortal(
    <dialog
      className="repoPicker"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section className="flexcol">
        <header className="row">
          <strong>Worktree files</strong>
          <small className="grow">{branch}</small>
          {!!imported.length && (
            <button
              aria-pressed={importsOnly}
              onClick={() => {
                showImports(!importsOnly);
                choose("");
                P([]);
                Q("");
                more(100);
              }}
            >
              Imports ({imported.length})
            </button>
          )}
          <button title="Close picker" onClick={close}>
            <X />
          </button>
        </header>
        <label className="row searchWell">
          <Search />
          <input
            placeholder="Search files, path:game, ext:gd, tag:food..."
            aria-label="Search worktree files"
            value={q}
            onChange={(e) => {
              Q(e.target.value);
              more(100);
            }}
          />
        </label>
        <div className={"fileBrowser" + (showPreview ? " peekFile" : "")}>
          <Folders index={index} active={folder} choose={choose} />
          <div className="pickScroll" ref={scroll}>
            {list.slice(0, limit).map((a) => (
              <div
                key={a.url}
                className="pickerRow"
                data-active={current === a}
              >
                <input
                  aria-label={"Select " + (a.source || a.name)}
                  type="checkbox"
                  checked={picked.includes(a)}
                  onChange={() => toggle(a)}
                />
                <button
                  type="button"
                  {...drag(a)}
                  title={"Preview " + (a.source || a.name)}
                  onClick={() => {
                    inspect(a);
                    preview(true);
                  }}
                  onDoubleClick={() => toggle(a)}
                >
                  <PreviewImage item={a} />
                  <span>
                    {a.name}
                    <small>
                      {a.file
                        ? "Imported" + (a.source ? " / " + a.source : "")
                        : a.source}
                    </small>
                  </span>
                </button>
              </div>
            ))}
            {list.length > limit && (
              <button onClick={() => more(limit + 100)}>Show more files</button>
            )}
            {!list.length && (
              <p>No results. Check the folder or change your search.</p>
            )}
          </div>
          <aside className="pickerPreview">
            {current && (
              <>
                <button
                  type="button"
                  className="returnToList"
                  onClick={() => preview(false)}
                >
                  Back to files
                </button>
                <Gallery key={current.url} items={[current]} />
                <small>{current.source || current.name}</small>
                <button
                  type="button"
                  className="outline"
                  onClick={() => toggle(current)}
                >
                  {picked.includes(current) ? "Deselect file" : "Select file"}
                </button>
                {!!labels(data.get(assetId(current))).length && (
                  <small>{labels(data.get(assetId(current))).join(", ")}</small>
                )}
              </>
            )}
          </aside>
        </div>
        {importsOnly && (
          <small>
            Imported copies stay on this device. Removing them keeps originals
            and attached copies.
          </small>
        )}
        <footer className="row">
          <label
            className="folderSource row"
            title="Save a local copy of this folder in Shed for this workspace"
          >
            <FolderOpen />
            Add folder
            <input
              hidden
              type="file"
              multiple
              ref={(el) => el?.setAttribute("webkitdirectory", "")}
              onChange={(e) => {
                const paths = new Set(snapshot.map((a) => a.source));
                const added = Array.from(e.target.files || [])
                  .filter(
                    (f) =>
                      !paths.has(f.webkitRelativePath) &&
                      !f.webkitRelativePath
                        .split("/")
                        .some(
                          (part) =>
                            part.startsWith(".") ||
                            ["node_modules", "target"].includes(part),
                        ),
                  )
                  .map((file) => ({
                    ...localFile(file),
                    source: file.webkitRelativePath,
                  }));
                repo.include(branch, added);
                update([...snapshot, ...added]);
                if (added.length) {
                  showImports(true);
                  choose("");
                  Q("");
                  P([]);
                }
                e.target.value = "";
              }}
            />
          </label>
          <small className="grow">
            {list.length} {list.length === 1 ? "file" : "files"}
          </small>
          {importsOnly && (
            <button
              onClick={removeImports}
              disabled={!picked.length && !list.length}
            >
              {picked.length
                ? "Remove selected"
                : q || folder
                  ? "Remove matches"
                  : "Remove all"}
            </button>
          )}
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            disabled={!picked.length}
            onClick={() => {
              add(picked);
              close();
            }}
          >
            Attach{picked.length ? " / " + picked.length : ""}
          </button>
        </footer>
      </section>
    </dialog>,
    document.body,
  );
}
export function FileMenu({
  add,
  branch,
  library,
}: {
  add: (a: Attachment[]) => void;
  branch?: string;
  library?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null),
    [open, O] = useState(false),
    repo = useContext(RepoFiles);
  return (
    <>
      <input
        hidden
        type="file"
        multiple
        ref={input}
        onChange={(e) => {
          add(Array.from(e.target.files || [], localFile));
          e.target.value = "";
        }}
      />
      <Pop title="Attach files" label={<AttachIcon />}>
        {(close) => (
          <>
            <button
              onClick={() => {
                close();
                input.current?.click();
              }}
            >
              <Monitor />
              From device
            </button>
            <button
              onClick={() => {
                close();
                O(true);
              }}
            >
              <FolderOpen />
              From repository
            </button>
            {library && (
              <button
                onClick={() => {
                  close();
                  library();
                }}
              >
                <BookOpenText />
                Prompt library
              </button>
            )}
          </>
        )}
      </Pop>
      {open && (
        <Picker
          items={repo.items(branch || repo.branch)}
          branch={branch || repo.branch}
          close={() => O(false)}
          add={add}
        />
      )}
    </>
  );
}

export function Prompt({
  branch,
  selectFiles,
  ref,
  ...props
}: React.ComponentProps<"textarea"> & {
  branch: string;
  selectFiles: (files: Attachment[], text: string) => void;
}) {
  const repo = useContext(RepoFiles),
    prefs = useContext(FilePrefs);
  const { data } = useMetadata(repo.scope || "");
  const [range, R] = useState<{ start: number; end: number; q: string }>(),
    [warning, warn] = useState(""),
    [active, A] = useState(0);
  const menu = useRef<HTMLDivElement>(null);
  function sync(el: HTMLTextAreaElement) {
    warn("");
    const end = el.selectionStart,
      m = el.value.slice(0, end).match(/(?:^|\s)@([^@\n]{0,90})$/);
    if (!m || el.selectionEnd !== end) {
      R(undefined);
      return;
    }
    R({ start: end - m[1].length - 1, end, q: m[1] });
    A(0);
  }
  const entries: {
    file?: Attachment;
    path: string;
    name: string;
    count?: number;
    imported?: number;
  }[] = [];
  if (range) {
    const dirs = new Map<string, { count: number; imported: number }>();
    for (const file of repo.items(branch)) {
      const path = file.source?.includes("/") ? file.source : file.name;
      if (!visibleFile(path, prefs)) continue;
      const parts = path.split("/");
      for (let n = 1; n < parts.length; n++) {
        const dir = parts.slice(0, n).join("/");
        const stats = dirs.get(dir) ?? { count: 0, imported: 0 };
        stats.count++;
        if (file.file) stats.imported++;
        dirs.set(dir, stats);
      }
      if (matchesFile(file, range.q, data.get(assetId(file))))
        entries.push({ file, path, name: file.name });
    }
    for (const [path, stats] of dirs)
      if (searchText(path, range.q))
        entries.push({ path, name: path.split("/").pop()!, ...stats });
    const query = range.q.toLowerCase(),
      suffix = query.includes(".") ? query.slice(query.lastIndexOf(".")) : "";
    const rank = (x: (typeof entries)[number]) => {
      const name = x.name.toLowerCase();
      if (name === query) return -1;
      return (
        Number(!!suffix && !name.endsWith(suffix)) * 4 +
        Number(!name.startsWith(query.split(".")[0])) * 2 +
        Number(!!x.file)
      );
    };
    entries.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }
  function pick(i: number) {
    if (!range || !entries[i]) return;
    const { path, file, count, imported = 0 } = entries[i],
      v = String(props.value || ""),
      token =
        "@" +
        (path.includes(" ") ? '"' + path + '"' : path) +
        (file ? "" : "/") +
        " ";
    const items = file
      ? [file]
      : imported
        ? repo
            .items(branch)
            .filter(
              (a) =>
                a.file &&
                a.source?.startsWith(path + "/") &&
                visibleFile(a.source, prefs),
            )
        : [];
    if (imported > 128) {
      warn(
        "Choose a smaller folder or individual files. A message supports up to 128 uploads.",
      );
      return;
    }
    if (!file && count !== imported)
      items.unshift(folderReference(path, (count || 0) - imported));
    selectFiles(items, v.slice(0, range.start) + token + v.slice(range.end));
    const pos = range.start + token.length;
    R(undefined);
    requestAnimationFrame(() => {
      if (ref && typeof ref !== "function") {
        ref.current?.focus();
        ref.current?.setSelectionRange(pos, pos);
      }
    });
  }
  useEffect(() => {
    menu.current
      ?.querySelector("[aria-selected=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [active, range]);
  return (
    <>
      {range && (
        <div
          className="refMenu"
          ref={menu}
          role="listbox"
          aria-label="Reference a file or folder"
        >
          <header className="row">
            <strong className="grow">Files and folders</strong>
            {branch}
          </header>
          {warning && <p role="alert">{warning}</p>}
          {entries
            .slice(0, 60)
            .map(({ file, path, name, count, imported }, i) => (
              <button
                type="button"
                key={path + i}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(i)}
              >
                {!file ? <FolderOpen /> : <PreviewImage item={file} />}
                <span>
                  {name}
                  <small>
                    {path}
                    {file?.file
                      ? " / imported"
                      : imported
                        ? " / " + imported + " imported"
                        : ""}
                  </small>
                </span>
                <small>{file ? kind(file) : count + " files"}</small>
              </button>
            ))}
          {!entries.length && <p>No matches in this workspace</p>}
        </div>
      )}
      <textarea
        {...props}
        ref={ref}
        onBlur={() => R(undefined)}
        onClick={(e) => sync(e.currentTarget)}
        onChange={(e) => {
          props.onChange?.(e);
          sync(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (range && !e.nativeEvent.isComposing) {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              R(undefined);
              return;
            }
            const n = Math.min(entries.length, 60);
            if (n && ["ArrowUp", "ArrowDown", "Enter", "Tab"].includes(e.key)) {
              e.preventDefault();
              if (e.key === "Tab" || e.key === "Enter") pick(active);
              else A((active + (e.key === "ArrowUp" ? -1 : 1) + n) % n);
              return;
            }
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
              R(undefined);
          }
          props.onKeyDown?.(e);
        }}
      />
    </>
  );
}
