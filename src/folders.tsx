import { memo, useMemo, useState } from "react";
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  Star,
  LayoutGrid,
} from "lucide-react";
import type { Attachment } from "./media";

export const collator = new Intl.Collator(undefined, { numeric: true });
export const directory = (item: Attachment) =>
  item.source?.split("/").slice(0, -1).join("/") || "";
export function folderIndex(items: Attachment[]) {
  const counts = new Map<string, number>(),
    children = new Set<string>();
  for (const item of items) {
    let folder = "";
    for (const part of directory(item).split("/")) {
      if (!part) continue;
      if (folder) children.add(folder);
      folder += (folder ? "/" : "") + part;
      counts.set(folder, (counts.get(folder) || 0) + 1);
    }
  }
  const folders = [...counts.keys()].sort(collator.compare);
  counts.set("", items.length);
  return { counts, children, folders };
}

export const Folders = memo(function Folders({
  index,
  active,
  choose,
  favorites,
}: {
  index: ReturnType<typeof folderIndex>;
  active: string;
  choose: (path: string) => void;
  favorites?: number;
}) {
  const { folders, children, counts } = index;
  const [collapsed, set] = useState<Set<string>>(
    () =>
      new Set(folders.filter((f) => f.includes("/") || folders.length > 200)),
  );
  const visible = useMemo(
    () =>
      folders.filter((f) => {
        let at = f.lastIndexOf("/");
        while (at !== -1) {
          if (collapsed.has(f.slice(0, at))) return false;
          at = f.lastIndexOf("/", at - 1);
        }
        return true;
      }),
    [collapsed, folders],
  );
  const all = favorites == null ? "All files" : "All media";
  return (
    <nav className="folderTree" aria-label="Folders">
      <button title={all} aria-pressed={!active} onClick={() => choose("")}>
        <LayoutGrid />
        <span>{all}</span>
        <small>{counts.get("")}</small>
      </button>
      {favorites != null && (
        <button
          title="Favorites"
          aria-pressed={active === "*"}
          onClick={() => choose("*")}
        >
          <Star />
          <span>Favorites</span>
          <small>{favorites}</small>
        </button>
      )}
      {visible.map((path) => {
        const parent = children.has(path),
          expanded = !collapsed.has(path);
        return (
          <div
            key={path}
            className="treePath"
            style={{
              paddingLeft: Math.min(4, path.split("/").length - 1) * 11,
            }}
          >
            {parent ? (
              <button
                className="fold"
                aria-expanded={expanded}
                title={(expanded ? "Collapse " : "Expand ") + path}
                onClick={() => {
                  const next = new Set(collapsed);
                  if (expanded) {
                    next.add(path);
                    if (active.startsWith(path + "/")) choose(path);
                  } else next.delete(path);
                  set(next);
                }}
              >
                {expanded ? <ChevronDown /> : <ChevronRight />}
              </button>
            ) : (
              <i />
            )}
            <button
              title={path}
              aria-pressed={active === path}
              onClick={() => choose(path)}
            >
              {active === path ? <FolderOpen /> : <Folder />}
              <span>{path.split("/").pop()}</span>
              <small>{counts.get(path)}</small>
            </button>
          </div>
        );
      })}
    </nav>
  );
});
