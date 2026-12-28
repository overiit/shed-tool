import {
  useMemo,
  useContext,
  useCallback,
  useLayoutEffect,
  useState,
  useRef,
  useEffect,
} from "react";
import { AssetGrid, type Groups } from "./asset-grid";
import { FilePrefs, fileGroup, visibleFile } from "./search";
import { ModelTile } from "./model";
import { usePreview } from "./media-version";
import { matchesFile } from "./files";
import {
  ExternalLink,
  Paperclip,
  Play,
  Plus,
  Folder,
  FolderPlus,
  Search,
  Star,
  LayoutGrid,
  List,
  X,
  ChevronRight,
  ArrowDownAZ,
  ArrowUpZA,
} from "lucide-react";
import {
  draggableFile,
  Preview,
  Gallery,
  FileIcon,
  kind,
  Destination,
  type Attachment,
} from "./media";
import { extensions, indexAssets } from "./extensions";

function MediaTile({ item }: { item: Attachment }) {
  const preview = usePreview(item);
  if (!preview) return <FileIcon item={item} />;
  switch (kind(item)) {
    case "Image":
      return <img src={preview.url} loading="lazy" alt="" />;
    case "Model":
      return <ModelTile key={preview.url} item={preview} />;
    default:
      return <video muted preload="metadata" src={preview.url} />;
  }
}
const collator = new Intl.Collator(undefined, { numeric: true });
const dir = (a: Attachment) =>
  a.source?.split("/").slice(0, -1).join("/") || "";
const id = (a: Attachment) => a.source || a.name;
const ext = (a: Attachment) => a.name.split(".").pop()!.toLowerCase();

export function Assets({
  compact = false,
  inspect,
  launchFile,
  initialSearch = "",
  scope,
  items,
  disabled,
  attach,
  play,
  importFiles,
}: {
  compact?: boolean;
  inspect: (asset: Attachment) => React.ReactNode;
  launchFile: (a: Attachment, mode: "folder" | "view") => void;
  initialSearch?: string;
  scope: string;
  items: Attachment[];
  disabled: string[];
  attach: (a: Attachment) => void;
  play: (s: string) => void;
  importFiles: (a: Attachment[]) => void;
}) {
  const prefs = useContext(FilePrefs),
    [selected, select] = useState<string[]>([]);
  const [query, Q] = useState(initialSearch),
    [filter, F] = useState("All"),
    [chosen, C] = useState<Attachment>(),
    [folder, D] = useState(""),
    [group, G] = useState("None"),
    [list, L] = useState(false),
    [reverse, R] = useState(false),
    [preview, V] = useState<Attachment>();
  const storage = "shed.pins." + scope;
  const [pins, P] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(storage) || "[]");
    } catch {
      return [];
    }
  });
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !document.querySelector("dialog[open]") &&
        !(e.target as HTMLElement).matches("input,textarea,select")
      ) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const all = useMemo(() => {
    const included = items.filter((a) =>
      visibleFile(a.source || a.name, prefs),
    );
    return [
      ...indexAssets(included, disabled).flatMap((e) =>
        e.asset ? [{ asset: e.asset, focus: e.focus }] : [],
      ),
      ...included
        .filter((a) => kind(a) === "File" && fileGroup(a.name, prefs))
        .map((asset) => ({ asset, focus: undefined })),
    ];
  }, [items, prefs, disabled]);
  const pinned = useMemo(() => new Set(pins), [pins]);
  const selection = useMemo(() => new Set(selected), [selected]);
  const { folders, counts, types } = useMemo(() => {
    const counts = new Map<string, number>(),
      types = new Set<string>();
    for (const { asset } of all) {
      types.add("." + ext(asset));
      let folder = "";
      for (const part of dir(asset).split("/")) {
        if (!part) continue;
        folder += (folder ? "/" : "") + part;
        counts.set(folder, (counts.get(folder) || 0) + 1);
      }
    }
    const folders = [...counts.keys()].sort(collator.compare);
    counts.set("", all.length);
    return { folders, counts, types: [...types].sort() };
  }, [all]);
  const favorites = useMemo(
    () => all.reduce((n, e) => n + Number(pinned.has(id(e.asset))), 0),
    [all, pinned],
  );
  const navigation = useMemo(
    () => (
      <nav>
        {["", "*", ...folders].map((d) => (
          <button
            key={d}
            title={d || "All media"}
            style={{
              paddingLeft: 8 + Math.min(3, d.split("/").length - 1) * 13,
            }}
            aria-pressed={folder === d}
            onClick={() => D(d)}
          >
            {d === "*" ? <Star /> : d ? <Folder /> : <LayoutGrid />}
            <span>
              {d === "*" ? "Favorites" : d.split("/").pop() || "All media"}
            </span>
            <small>{d === "*" ? favorites : counts.get(d)}</small>
          </button>
        ))}
      </nav>
    ),
    [folders, counts, favorites, folder],
  );
  const sorted = useMemo(() => {
    return [...all].sort((a, b) =>
      collator.compare(a.asset.name, b.asset.name),
    );
  }, [all]);
  const matches = useMemo(() => {
    const results = sorted.filter(({ asset: a }) => {
      if (
        folder === "*"
          ? !pinned.has(id(a))
          : folder && !a.source?.startsWith(folder + "/")
      )
        return false;
      return (
        (!query || matchesFile(a, query)) &&
        (filter === "All" ||
          "group:" + (fileGroup(a.name, prefs) || "Other") === filter ||
          kind(a) === filter ||
          "." + ext(a) === filter)
      );
    });
    return reverse ? results.reverse() : results;
  }, [sorted, folder, query, filter, reverse, pinned, prefs]);
  const { picked, entry } = useMemo(() => {
    const chosenEntries = selection.size
      ? matches.filter((e) => selection.has(id(e.asset)))
      : [];
    return {
      picked: chosenEntries.map((e) => e.asset),
      entry:
        chosenEntries[0] ??
        (chosen && matches.find((e) => e.asset.url === chosen.url)) ??
        matches[0],
    };
  }, [selection, matches, chosen]);
  const groups = useMemo<Groups>(() => {
    const result = new Map<string, Attachment[]>();
    for (const { asset: a } of matches) {
      const label =
        group === "Group"
          ? fileGroup(a.name, prefs) || "Other"
          : group === "Type"
            ? kind(a)
            : group === "Folder"
              ? dir(a) || "Other"
              : "";
      if (!result.has(label)) result.set(label, []);
      result.get(label)!.push(a);
    }
    return [...result].sort(([a], [b]) => collator.compare(a, b));
  }, [matches, group, prefs]);
  const reset = useCallback(() => {
    Q("");
    F("All");
    D("");
  }, []);
  const handler = useRef(attach);
  useLayoutEffect(() => {
    handler.current = attach;
  }, [attach]);
  const toggle = useCallback((asset: Attachment) => {
    const key = id(asset);
    select((current) =>
      current.includes(key)
        ? current.filter((x) => x !== key)
        : [...current, key],
    );
  }, []);
  const renderTile = useCallback(
    (a: Attachment, i: number) => (
      <div className="tileWrap" key={id(a) + i}>
        <button
          {...draggableFile(a, selection.has(id(a)) ? picked : [a])}
          className="shelfTile"
          title={id(a)}
          aria-pressed={
            picked.length ? selection.has(id(a)) : entry?.asset === a
          }
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey || e.shiftKey) {
              toggle(a);
              return;
            }
            select([]);
            C(a);

            if (compact) V(a);
          }}
          onDoubleClick={() => V(a)}
        >
          <div>
            {["Image", "Model", "Video"].includes(kind(a)) ? (
              <MediaTile item={a} />
            ) : (
              <FileIcon item={a} />
            )}
            {pinned.has(id(a)) && <Star />}
          </div>
          <span>{a.name}</span>
          {list && <small>{dir(a)}</small>}
        </button>
        <button
          className="tileAttach"
          title={"Attach " + a.name}
          onClick={() => handler.current(a)}
        >
          <Paperclip />
        </button>
        <input
          aria-label={"Select " + a.name}
          type="checkbox"
          checked={selection.has(id(a))}
          onChange={() => toggle(a)}
        />
      </div>
    ),
    [pinned, toggle, selection, entry, list, picked, compact],
  );
  function pin(a: Attachment) {
    const next = pins.includes(id(a))
      ? pins.filter((x) => x !== id(a))
      : [...pins, id(a)];
    P(next);
    try {
      localStorage.setItem(storage, JSON.stringify(next));
    } catch {}
  }
  return (
    <>
      <div className="row shelfTools">
        <label className="row searchWell">
          <Search />
          <input
            ref={search}
            aria-label="Search assets"
            placeholder="Search files, folders, ext:glb... "
            value={query}
            onChange={(e) => Q(e.target.value)}
          />
          {query ? (
            <button title="Clear search" onClick={() => Q("")}>
              <X />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </label>
        <select
          aria-label="Asset type"
          value={filter}
          onChange={(e) => F(e.target.value)}
        >
          <option value="All">All types</option>
          {["Model", "Image", "Audio", "Video"].map((t) => (
            <option key={t}>{t}</option>
          ))}
          <optgroup label="Custom groups">
            {prefs.groups.map((g, i) => (
              <option key={i} value={"group:" + g.name}>
                {g.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Extensions">
            {types.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </optgroup>
        </select>
        <select
          aria-label="Group assets"
          value={group}
          onChange={(e) => G(e.target.value)}
        >
          <option value="None">No grouping</option>
          <option value="Folder">By folder</option>
          <option value="Type">By type</option>
          <option value="Group">By group</option>
        </select>
        <label className="outline row">
          <FolderPlus />
          Folder
          <input
            hidden
            type="file"
            multiple
            ref={(el) => el?.setAttribute("webkitdirectory", "")}
            onChange={(e) => {
              const added = Array.from(e.target.files ?? [])
                .filter(
                  (file) =>
                    !/(^|\/)(\.git|\.godot|node_modules|target)(\/|$)/.test(
                      file.webkitRelativePath,
                    ) &&
                    (kind({ file, name: file.name, url: "" }) !== "File" ||
                      !!fileGroup(file.name, prefs)),
                )
                .map((file) => ({
                  name: file.name,
                  source: file.webkitRelativePath,
                  file,
                  url: URL.createObjectURL(file),
                }));
              importFiles(added);
              C(added[0]);
              reset();
              F("All");
            }}
          />
        </label>
        <label className="outline row">
          <Plus />
          Import
          <input
            hidden
            type="file"
            multiple
            onChange={(e) => {
              const added = Array.from(e.target.files ?? []).map((file) => ({
                name: file.name,
                file,
                url: URL.createObjectURL(file),
              }));
              importFiles(added);
              C(added[0]);
              reset();
              F("All");
            }}
          />
        </label>
      </div>
      {picked.length > 0 && (
        <div className="row pickActions">
          <button
            onClick={() => {
              picked.forEach(attach);
              select([]);
            }}
          >
            <Paperclip />
            Attach {picked.length}
          </button>
          <button onClick={() => select([])}>Clear</button>
        </div>
      )}
      <div className="shelfGrid">
        {navigation}
        <section className="fileGrid">
          <div className="row shelfBar">
            <small className="grow">
              {matches.length} {matches.length === 1 ? "asset" : "assets"}
            </small>
            <button title="Reverse name order" onClick={() => R(!reverse)}>
              {reverse ? <ArrowUpZA /> : <ArrowDownAZ />}
            </button>
            <button
              title="Grid view"
              aria-pressed={!list}
              onClick={() => L(false)}
            >
              <LayoutGrid />
            </button>
            <button
              title="List view"
              aria-pressed={list}
              onClick={() => L(true)}
            >
              <List />
            </button>
          </div>
          <AssetGrid
            key={JSON.stringify([folder, query, filter])}
            list={list}
            groups={groups}
            reset={reset}
            renderTile={renderTile}
          />
        </section>
        {!compact && (
          <section className="inspectAsset">
            {entry && (
              <>
                <div className="row">
                  <strong className="grow">{entry.asset.name}</strong>
                  <button
                    title="Toggle favorite"
                    aria-pressed={pins.includes(id(entry.asset))}
                    onClick={() => pin(entry.asset)}
                  >
                    <Star />
                  </button>
                </div>
                <Gallery
                  key={entry.asset.url.slice(-40) + entry.asset.name}
                  items={[entry.asset]}
                  attach={attach}
                  open={V}
                />
                <div className="row openAsset">
                  <button onClick={() => launchFile(entry.asset, "folder")}>
                    {" "}
                    <Folder />
                    Show in folder
                  </button>
                  <button onClick={() => launchFile(entry.asset, "view")}>
                    {" "}
                    <ExternalLink />
                    Open in{" "}
                    {["Video", "Audio"].includes(kind(entry.asset))
                      ? "media player"
                      : kind(entry.asset) === "Model"
                        ? "3D viewer"
                        : kind(entry.asset) === "Image"
                          ? "image viewer"
                          : "default app"}
                  </button>
                </div>

                <p>
                  {kind(entry.asset)} <ChevronRight />
                  {id(entry.asset)}
                </p>
                <div className="row">
                  <div className="launch row">
                    <button
                      className="primary"
                      onClick={() => attach(entry.asset!)}
                    >
                      <Paperclip />
                      Attach to chat
                    </button>
                    <Destination item={entry.asset} primary />
                  </div>
                  {entry.focus && (
                    <button
                      className="outline"
                      onClick={() => play(entry.focus!)}
                    >
                      <Play />
                      Plan workflow
                    </button>
                  )}
                </div>
                {inspect(entry.asset)}
              </>
            )}
          </section>
        )}
      </div>
      {preview && (
        <Preview item={preview} close={() => V(undefined)} attach={attach} />
      )}
    </>
  );
}

export function Extensions({
  disabled,
  set,
}: {
  disabled: string[];
  set: (v: string[]) => void;
}) {
  return (
    <>
      <p>
        Built-in systems contribute to asset discovery and workflow context.
        Turning one off keeps existing messages intact.
      </p>
      {extensions.map((x) => (
        <label key={x.id} className="row extension">
          <input
            type="checkbox"
            checked={!disabled.includes(x.id)}
            onChange={() =>
              set(
                disabled.includes(x.id)
                  ? disabled.filter((k) => k !== x.id)
                  : [...disabled, x.id],
              )
            }
          />
          <div>
            <strong>{x.label}</strong>
            <small>{x.description}</small>
          </div>
        </label>
      ))}
    </>
  );
}
