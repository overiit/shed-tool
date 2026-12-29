import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  FileCode2,
  FileJson,
  FileText,
  FileSliders,
  FileImage,
  Box,
  Film,
  AudioLines,
} from "lucide-react";
import { RightClick } from "./Navigation";
import { FileActivity } from "./FileActivity";
import { AttachIcon } from "./chat-actions";
import { draggableFile, kind, type Attachment } from "./media";
import { folderReference } from "./files";
import { collator } from "./folders";
import { call, type Repo } from "./native";

type Node = {
  path: string;
  name: string;
  parent: string;
  children: Map<string, Node>;
  file?: Attachment;
  count: number;
};
const height = 24;
export type TreeMemory = {
  expanded?: Set<string>;
  top: number;
  reveal?: string;
};
function tree(files: Attachment[]) {
  const root = new Map<string, Node>();
  for (const file of files) {
    let siblings = root,
      parent = "";
    const parts = file.source!.split("/");
    for (const [index, name] of parts.entries()) {
      const path = parent ? parent + "/" + name : name;
      let next = siblings.get(name);
      if (!next) {
        next = { path, name, parent, children: new Map(), count: 0 };
        siblings.set(name, next);
      }
      next.count++;
      if (index === parts.length - 1) next.file = file;
      siblings = next.children;
      parent = path;
    }
  }
  return root;
}
function ancestors(path: string) {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
}
function icon(item: Attachment) {
  const type = kind(item);
  if (type === "Image") return FileImage;
  if (type === "Model") return Box;
  if (type === "Video") return Film;
  if (type === "Audio") return AudioLines;
  if (
    /\.(gd|cs|rs|js|ts|jsx|tsx|gdshader|html|py|cpp|h|c|css)$/i.test(item.name)
  )
    return FileCode2;
  if (/\.(json|toml|xml|ya?ml)$/i.test(item.name)) return FileJson;
  if (/\.(tscn|tres|godot|cfg|ini)$/i.test(item.name)) return FileSliders;
  return FileText;
}
function visible(
  nodes: Map<string, Node>,
  expanded: Set<string>,
  filtering: boolean,
) {
  const rows: { node: Node; depth: number; open: boolean }[] = [];
  function append(items: Map<string, Node>, depth: number) {
    const sorted = [...items.values()].sort(
      (a, b) =>
        Number(!!a.file) - Number(!!b.file) || collator.compare(a.name, b.name),
    );
    for (const node of sorted) {
      const open = !node.file && expanded.has(node.path) !== filtering;
      rows.push({ node, open, depth });
      if (open) append(node.children, depth + 1);
    }
  }
  append(nodes, 0);
  return rows;
}
type Props = {
  repo: Repo;
  files: Attachment[];
  path: string;
  query: string;
  memory: TreeMemory;
  select: (path: string) => void;
  visit: (path: string) => void;
  attach: (file: Attachment) => void;
  search: (path: string) => void;
  create: (path: string) => void;
};
export function FileTree({
  repo,
  files,
  path,
  query,
  memory,
  select,
  visit,
  attach,
  search,
  create,
}: Props) {
  const root = useMemo(() => tree(files), [files]);
  const changes = useMemo(
    () =>
      new Map(
        repo.changes.map((c) => [
          c.path,
          c.conflict ? "!" : c.work.trim() || c.index.trim() || "M",
        ]),
      ),
    [repo.changes],
  );
  const [expanded, expand] = useState(() => {
    if (query) return new Set<string>();
    const parents = [...root.values()].filter((n) => !n.file);
    return (
      memory.expanded ??
      new Set(
        parents.length === 1 && parents[0].count <= 100
          ? [parents[0].path]
          : [],
      )
    );
  });
  const [cursor, focus] = useState(path),
    [top, scroll] = useState(query ? 0 : memory.top),
    [size, resize] = useState(600);
  const el = useRef<HTMLDivElement>(null),
    context = useContext(RightClick);
  const restoring = useRef(!query && memory.reveal === path);
  const rows = useMemo(
    () => visible(root, expanded, !!query),
    [root, expanded, query],
  );
  const position = Math.max(
    0,
    rows.findIndex((row) => row.node.path === cursor),
  );
  const start = Math.max(0, Math.floor(top / height) - 10),
    end = Math.ceil((top + size) / height) + 10;
  useLayoutEffect(() => {
    const viewport = el.current!;
    const observer = new ResizeObserver(() => resize(viewport.clientHeight));
    observer.observe(viewport);
    viewport.scrollTop = query ? 0 : memory.top;
    scroll(viewport.scrollTop);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (query || !path || memory.reveal === path) return;
    const parents = ancestors(path);
    memory.reveal = path;
    focus(path);
    if (parents.some((p) => !expanded.has(p)))
      expand(new Set([...expanded, ...parents]));
  }, [path, query]);
  useLayoutEffect(() => {
    if (!query) memory.expanded = expanded;
  }, [expanded, query]);
  useLayoutEffect(() => {
    const viewport = el.current!;
    if (restoring.current) {
      restoring.current = false;
      return;
    }
    if (!cursor || rows[position]?.node.path !== cursor) return;
    if (position * height < viewport.scrollTop)
      viewport.scrollTop = position * height;
    if ((position + 1) * height > viewport.scrollTop + viewport.clientHeight)
      viewport.scrollTop = (position + 1) * height - viewport.clientHeight;
  }, [position, cursor]);
  function toggle(node: Node) {
    focus(node.path);
    if (node.file) {
      select(node.parent);
      visit(node.path);
      return;
    }
    const next = new Set(expanded);
    if (next.has(node.path)) next.delete(node.path);
    else next.add(node.path);
    expand(next);
    select(next.has(node.path) !== !!query ? node.path : node.parent);
  }
  function keyboard(e: React.KeyboardEvent) {
    const current = rows[position];
    if (!current) return;
    const { open, node } = current;
    let index = position;
    switch (e.key) {
      case "ArrowUp":
        index--;
        break;
      case "ArrowDown":
        index++;
        break;
      case "Home":
        index = 0;
        break;
      case "End":
        index = rows.length - 1;
        break;
      case "ArrowRight":
        if (!node.file) {
          if (open) index++;
          else toggle(node);
        }
        break;
      case "ArrowLeft":
        if (open) toggle(node);
        else if (node.parent) focus(node.parent);
        break;
      case "Enter":
      case " ":
        toggle(node);
        break;
      default:
        return;
    }
    e.stopPropagation();
    e.preventDefault();
    if (index !== position && rows[index]) focus(rows[index].node.path);
  }
  return (
    <div
      className="worktreeTree"
      ref={el}
      role="tree"
      aria-label="Workspace files"
      tabIndex={0}
      aria-activedescendant={rows.length ? "file-row-" + position : undefined}
      onKeyDown={keyboard}
      onScroll={(e) => {
        scroll(e.currentTarget.scrollTop);
        if (!query) memory.top = e.currentTarget.scrollTop;
      }}
    >
      <div style={{ height: rows.length * height }}>
        {rows.slice(start, end).map(({ node, open, depth }, offset) => {
          const index = start + offset;
          const item = node.file ?? folderReference(node.path, node.count),
            Icon = node.file ? icon(item) : open ? FolderOpen : Folder;
          const state = changes.get(node.path);
          return (
            <div
              key={node.path}
              id={"file-row-" + index}
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={node.file ? undefined : open}
              aria-selected={!!node.file && node.path === path}
              data-current={position === index}
              style={{
                top: index * height,
                paddingLeft: Math.min(depth * 13, 115) + 4,
                height,
              }}
            >
              <button
                type="button"
                className="treeLabel"
                tabIndex={-1}
                title={node.path}
                {...draggableFile(item)}
                onClick={() => {
                  el.current?.focus({ preventScroll: true });
                  toggle(node);
                }}
                onContextMenu={(e) =>
                  context(e, [
                    ...(node.file
                      ? [{ name: "Open file", run: () => toggle(node) }]
                      : [
                          {
                            name: "New file here",
                            run: () => create(node.path + "/"),
                          },
                          {
                            name: "Search this folder",
                            run: () => search(node.path),
                          },
                        ]),
                    { name: "Attach to chat", run: () => attach(item) },
                    {
                      name: "Copy relative path",
                      run: () => navigator.clipboard.writeText(node.path),
                    },
                    {
                      name: "Show in folder",
                      run: () =>
                        call("assets", repo.root, "folder", {
                          path: node.path,
                        }),
                    },
                  ])
                }
              >
                {node.file ? <i /> : open ? <ChevronDown /> : <ChevronRight />}
                <Icon className={node.file ? "treeFile" : "treeFolder"} />
                <span>{node.name}</span>
                {node.file && <FileActivity compact path={node.path} />}
                {state && (
                  <small title="Local changes">
                    {state === "?" ? "U" : state}
                  </small>
                )}
              </button>
              <button
                className="attachTree"
                type="button"
                tabIndex={-1}
                title={"Attach " + node.path + " to chat"}
                onClick={() => attach(item)}
              >
                <AttachIcon />
              </button>
            </div>
          );
        })}
      </div>
      {!rows.length && <p>No files match.</p>}
    </div>
  );
}
