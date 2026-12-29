import { RightClick } from "./Navigation";
import { FileActivity } from "./FileActivity";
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
import { Folders, folderIndex, directory as dir, collator } from "./folders";
import { SuggestTags, EditTags } from "./asset-labels";
import { useMetadata, assetId as id } from "./asset-meta";
import { usePreview } from "./media-version";
import { isBlend } from "./Blender";
import { matchesFile } from "./files";
import { AttachIcon } from "./chat-actions";
import {
  ExternalLink,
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
  PreviewImage,
  kind,
  Destination,
  type Attachment,
} from "./media";
import { extensions, indexAssets } from "./extensions";

function MediaTile({ item }: { item: Attachment }) {
  const preview = usePreview(item);
  if (!preview) return <FileIcon item={item} />;
  return <video muted preload="metadata" src={preview.url} />;
}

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
  const menu = useContext(RightClick);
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
        !(e.target as HTMLElement).closest(
          "input,textarea,select,[contenteditable=true]",
        )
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
  const { data } = useMetadata(scope);
  const { index, types } = useMemo(() => {
    const assets = all.map((e) => e.asset);
    return {
      index: folderIndex(assets),
      types: [...new Set(assets.map((a) => "." + ext(a)))].sort(),
    };
  }, [all]);
  const tags = useMemo(
    () =>
      [
        ...new Set(all.flatMap(({ asset }) => data.get(id(asset))?.tags || [])),
      ].sort(),
    [all, data],
  );
  const favorites = useMemo(
    () => all.reduce((n, e) => n + Number(pinned.has(id(e.asset))), 0),
    [all, pinned],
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
        (!query || matchesFile(a, query, data.get(id(a)))) &&
        (filter === "All" ||
          (filter.startsWith("tag:") &&
            data.get(id(a))?.tags.includes(filter.slice(4))) ||
          "group:" + (fileGroup(a.name, prefs) || "Other") === filter ||
          kind(a) === filter ||
          "." + ext(a) === filter)
      );
    });
    return reverse ? results.reverse() : results;
  }, [sorted, folder, query, filter, reverse, pinned, prefs, data]);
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
          : group === "Tag"
            ? data.get(id(a))?.tags[0] || "Untagged"
            : group === "Type"
              ? kind(a)
              : group === "Folder"
                ? dir(a) || "Other"
                : "";
      if (!result.has(label)) result.set(label, []);
      result.get(label)!.push(a);
    }
    return [...result].sort(([a], [b]) => collator.compare(a, b));
  }, [matches, group, prefs, data]);
  const reset = useCallback(() => {
    Q("");
    F("All");
    D("");
  }, []);
  useEffect(() => {
    if (filter.startsWith("tag:") && !tags.includes(filter.slice(4))) F("All");
  }, [tags, filter]);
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
      <div
        className="tileWrap"
        key={id(a) + i}
        onContextMenu={(e) =>
          menu(e, [
            { name: "Preview", run: () => V(a) },
            { name: "Attach to chat", run: () => handler.current(a) },
            {
              name: pinned.has(id(a)) ? "Remove favorite" : "Add favorite",
              run: () => pin(a),
            },
            {
              name: selection.has(id(a)) ? "Deselect" : "Select",
              run: () => toggle(a),
            },
            {
              name: "Copy path",
              run: () => navigator.clipboard.writeText(a.source || a.name),
            },
            ...(a.source
              ? [
                  {
                    name: "Show in folder",
                    run: () => launchFile(a, "folder"),
                  },
                  ...(!isBlend(a)
                    ? [
                        {
                          name: "Open externally",
                          run: () => launchFile(a, "view"),
                        },
                      ]
                    : []),
                ]
              : []),
          ])
        }
      >
        <button
          {...draggableFile(a, selection.has(id(a)) ? picked : [a])}
          className="shelfTile"
          title={a.source || a.name}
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
            {kind(a) === "Video" ? (
              <MediaTile item={a} />
            ) : (
              <PreviewImage item={a} />
            )}
            {pinned.has(id(a)) && <Star />}
            {!a.file && <FileActivity compact path={a.source} />}
          </div>
          <span>{a.name}</span>
          {list && <small>{dir(a)}</small>}
        </button>
        <button
          className="tileAttach"
          title={"Attach " + a.name}
          onClick={() => handler.current(a)}
        >
          <AttachIcon />
        </button>
        <input
          aria-label={"Select " + a.name}
          type="checkbox"
          checked={selection.has(id(a))}
          onChange={() => toggle(a)}
        />
      </div>
    ),
    [menu, launchFile, pinned, toggle, selection, entry, list, picked, compact],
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
            placeholder="Search files, tag:food, ext:glb..."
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
          {!!tags.length && (
            <optgroup label="Tags">
              {tags.map((t) => (
                <option key={t} value={"tag:" + t}>
                  {t}
                </option>
              ))}
            </optgroup>
          )}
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
          <option value="Tag">By first tag</option>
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
            <AttachIcon />
            Attach {picked.length}
          </button>
          <SuggestTags files={picked} />
          <button onClick={() => select([])}>Clear</button>
        </div>
      )}
      <div className="shelfGrid">
        <Folders
          index={index}
          active={folder}
          choose={D}
          favorites={favorites}
        />
        <section className="fileGrid">
          <div className="row shelfBar">
            <small className="grow">
              {matches.length} {matches.length === 1 ? "asset" : "assets"}
            </small>
            {!compact && !picked.length && matches.length > 1 && (
              <SuggestTags files={matches.slice(0, 41).map((e) => e.asset)} />
            )}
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
                {!entry.asset.file && (
                  <FileActivity
                    key={entry.asset.source}
                    path={entry.asset.source}
                  />
                )}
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
                  {!isBlend(entry.asset) && (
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
                  )}
                </div>

                <p>
                  {kind(entry.asset)} <ChevronRight />
                  {entry.asset.source || entry.asset.name}
                </p>
                <div className="row">
                  <div className="launch row">
                    <button
                      className="primary"
                      onClick={() => attach(entry.asset!)}
                    >
                      <AttachIcon />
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
                <EditTags
                  key={id(entry.asset)}
                  item={entry.asset}
                  scope={scope}
                  filter={(s) => {
                    reset();
                    Q(s);
                  }}
                />
                {inspect(entry.asset)}
              </>
            )}
          </section>
        )}
      </div>
      {preview && (
        <Preview
          item={preview}
          close={() => V(undefined)}
          attach={attach}
          before={!preview.file && <FileActivity path={preview.source} />}
        />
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
