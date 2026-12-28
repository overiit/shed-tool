import { useMemo, useContext } from "react";
import { FilePrefs, fileGroup, visibleFile } from "./search";
import { draggableFile } from "./media";
import { ExternalLink } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { Paperclip, Play, Plus } from "lucide-react";
import { ModelTile } from "./model";
import { matchesFile } from "./files";
import {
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
  Preview,
  Gallery,
  FileIcon,
  kind,
  Destination,
  type Attachment,
} from "./media";
import { extensions, indexAssets } from "./extensions";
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
  const groupOf = (a: Attachment) => fileGroup(a.name, prefs) || "Other";
  const dir = (a: Attachment) =>
    a.source?.split("/").slice(0, -1).join("/") || "";
  const id = (a: Attachment) => a.source || a.name;
  const ext = (a: Attachment) => a.name.split(".").pop()!.toLowerCase();
  const folders = useMemo(
    () =>
      [
        ...new Set(
          all.flatMap(({ asset }) =>
            dir(asset)
              .split("/")
              .map((_, i, arr) => arr.slice(0, i + 1).join("/"))
              .filter(Boolean),
          ),
        ),
      ].sort(),
    [all],
  );
  const within = (a: Attachment, d: string) =>
    !d ||
    (d === "*"
      ? pins.includes(id(a))
      : dir(a) === d || dir(a).startsWith(d + "/"));
  const matches = useMemo(() => {
    const collator = new Intl.Collator(undefined, { numeric: true });
    return all
      .filter(
        ({ asset: a }) =>
          within(a, folder) &&
          matchesFile(a, query) &&
          (filter === "All" ||
            "group:" + groupOf(a) === filter ||
            kind(a) === filter ||
            "." + ext(a) === filter),
      )
      .sort(
        (a, b) =>
          (reverse ? -1 : 1) * collator.compare(a.asset.name, b.asset.name),
      );
  }, [all, folder, query, filter, reverse, pins]);
  const picked = matches
    .filter((e) => selected.includes(id(e.asset)))
    .map((e) => e.asset);
  const groups = new Map<string, typeof matches>();
  for (const e of matches) {
    const label =
      group === "Group"
        ? groupOf(e.asset)
        : group === "Type"
          ? kind(e.asset)
          : group === "Folder"
            ? dir(e.asset) || "Other"
            : "";
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(e);
  }
  const entry =
    matches.find((e) => e.asset === picked[0]) ??
    matches.find((e) => e.asset.url === chosen?.url) ??
    matches[0];
  function reset() {
    Q("");
    F("All");
    D("");
  }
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
            {[...new Set(all.map((e) => "." + ext(e.asset)))]
              .sort()
              .map((t) => (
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
              <small>{all.filter((e) => within(e.asset, d)).length}</small>
            </button>
          ))}
        </nav>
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
          <div className="assetlist" key={folder + query + filter}>
            {!matches.length && (
              <p>
                No assets here. <button onClick={reset}>View all media</button>
              </p>
            )}
            {[...groups]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([label, rows]) => (
                <div key={label}>
                  {label && (
                    <h4>
                      {label} / {rows.length}
                    </h4>
                  )}
                  <div className={list ? "tileRows" : "tiles"}>
                    {rows.map(({ asset: a }, i) => (
                      <div className="tileWrap" key={id(a) + i}>
                        <button
                          {...draggableFile(
                            a,
                            selected.includes(id(a)) ? picked : [a],
                          )}
                          className="shelfTile"
                          title={id(a)}
                          aria-pressed={
                            picked.length
                              ? selected.includes(id(a))
                              : entry?.asset === a
                          }
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey || e.shiftKey) {
                              select(
                                selected.includes(id(a))
                                  ? selected.filter((x) => x !== id(a))
                                  : [...selected, id(a)],
                              );
                              return;
                            }
                            select([]);
                            C(a);

                            if (compact) V(a);
                          }}
                          onDoubleClick={() => V(a)}
                        >
                          <div>
                            {kind(a) === "Image" ? (
                              <img src={a.url} loading="lazy" alt="" />
                            ) : kind(a) === "Model" ? (
                              <ModelTile key={a.url.slice(-48)} item={a} />
                            ) : kind(a) === "Video" ? (
                              <video muted preload="metadata" src={a.url} />
                            ) : (
                              <FileIcon item={a} />
                            )}
                            {pins.includes(id(a)) && <Star />}
                          </div>
                          <span>{a.name}</span>
                          {list && <small>{dir(a)}</small>}
                        </button>
                        <button
                          className="tileAttach"
                          title={"Attach " + a.name}
                          onClick={() => attach(a)}
                        >
                          <Paperclip />
                        </button>
                        <input
                          aria-label={"Select " + a.name}
                          type="checkbox"
                          checked={selected.includes(id(a))}
                          onChange={() =>
                            select(
                              selected.includes(id(a))
                                ? selected.filter((x) => x !== id(a))
                                : [...selected, id(a)],
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
          </div>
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
