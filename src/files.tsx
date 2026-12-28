import { FilePrefs, searchText, visibleFile } from "./search";
import { createContext, useContext, useState, useRef, useEffect } from "react";
import { Paperclip, FolderOpen, Monitor, Search, X } from "lucide-react";
import { Pop } from "./controls";
import { confirmAction } from "./confirm";
import { kind, FileIcon, PreviewImage, type Attachment } from "./media";
import { createPortal } from "react-dom";
export const RepoFiles = createContext<{
  branch: string;
  items: (branch: string) => Attachment[];
  include: (branch: string, items: Attachment[]) => void;
  removeImports: (items: Set<Attachment>) => void;
}>({ branch: "", items: () => [], include: () => {}, removeImports: () => {} });
export const localFile = (file: File): Attachment => ({
  name: file.name,
  file,
  url: URL.createObjectURL(file),
});
export function matchesFile(a: Attachment, query: string) {
  const path = (a.source || "").toLowerCase(),
    name = a.name.toLowerCase(),
    text = path + " " + name + " " + kind(a).toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((q) => {
      const [key, v] = q.split(":");
      if (v && key === "type") return kind(a).toLowerCase().startsWith(v);
      if (v && key === "path") return path.includes(v);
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
  const list = snapshot
    .filter(
      (a) =>
        (importsOnly ? !!a.file : visibleFile(a.source || a.name, prefs)) &&
        matchesFile(a, q),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const imported = snapshot.filter((a) => a.file);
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
            placeholder="Search files, path:game, ext:gd..."
            aria-label="Search worktree files"
            value={q}
            onChange={(e) => {
              Q(e.target.value);
              more(100);
            }}
          />
        </label>
        <small>
          Imported copies stay on this device for this workspace. Manage them
          under Imports.
        </small>
        <div className="pickScroll">
          {list.slice(0, limit).map((a, i) => (
            <label key={i} className="row">
              <input
                type="checkbox"
                checked={picked.includes(a)}
                onChange={(e) =>
                  P(
                    e.target.checked
                      ? [...picked, a]
                      : picked.filter((x) => x !== a),
                  )
                }
              />
              {kind(a) === "Image" ? (
                <PreviewImage item={a} />
              ) : (
                <FileIcon item={a} />
              )}
              <span>
                {a.name}
                <small>
                  {a.file
                    ? "Imported" + (a.source ? " / " + a.source : "")
                    : a.source}
                </small>
              </span>
            </label>
          ))}
          {list.length > limit && (
            <button onClick={() => more(limit + 100)}>Show more files</button>
          )}
          {!list.length && (
            <p>
              No indexed files match. Try a different name or attach from your
              device.
            </p>
          )}
        </div>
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
                  Q("");
                  P([]);
                }
                e.target.value = "";
              }}
            />
          </label>
          <small className="grow">{list.length} files</small>
          {importsOnly && (
            <button
              onClick={removeImports}
              disabled={!picked.length && !list.length}
            >
              {picked.length
                ? "Remove selected"
                : q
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
}: {
  add: (a: Attachment[]) => void;
  branch?: string;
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
      <Pop title="Attach files" label={<Paperclip />}>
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
      if (matchesFile(file, range.q))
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
    const { path, name, file, count, imported = 0 } = entries[i],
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
      items.unshift({
        name: name + "/",
        source: path + "/",
        url:
          "data:text/plain;charset=utf-8," +
          encodeURIComponent(
            path + "/\n" + ((count || 0) - imported) + " indexed files",
          ),
        folder: true,
      });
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
                {!file ? (
                  <FolderOpen />
                ) : kind(file) === "Image" ? (
                  <PreviewImage item={file} />
                ) : (
                  <FileIcon item={file} />
                )}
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
