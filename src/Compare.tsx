import { useEffect, useState } from "react";
import { GitBranch, History, Paperclip, RefreshCw } from "lucide-react";
import { git, leaf, type Commit, type Repo } from "./native";
import { Gallery, kind, type Attachment } from "./media";
import { localFile } from "./files";

type Props = {
  repo: Repo;
  path: string;
  rev?: string;
  attach: (item: Attachment) => void;
};
type Side = {
  bytes?: Uint8Array<ArrayBuffer>;
  file?: Attachment;
  notice?: string;
};
type Result = {
  patch?: string;
  left?: Side;
  right?: Side;
  summary?: string;
  offset?: number;
};

const mime: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  flac: "audio/flac",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
};
const number = (n: number) => n.toLocaleString();
const short = (rev: string) =>
  rev
    .replace(/^:index$/, "Staged version")
    .replace(/^refs\/(heads|remotes)\//, "")
    .replace(/^([a-f0-9]{8})[a-f0-9]{32,}$/, "$1");
const label = (c: Commit) => short(c.id) + " / " + c.message;

async function load(root: string, path: string, rev?: string): Promise<Side> {
  try {
    const { data, size } = await git<{ data: string; size: number }>(
      root,
      "file",
      { path, rev, lfs: true },
    );
    const bytes =
      typeof Uint8Array.fromBase64 === "function"
        ? Uint8Array.fromBase64(data)
        : Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    if (
      size < 1024 &&
      new TextDecoder()
        .decode(bytes)
        .startsWith("version https://git-lfs.github.com/spec/v1")
    ) {
      return {
        notice:
          "Only a Git LFS pointer is available. Fetch this version's LFS object to preview it.",
      };
    }
    const name =
        (rev ? short(rev).replace(/[^a-zA-Z0-9_-]+/g, "-") + "-" : "") +
        leaf(path),
      type =
        mime[name.split(".").pop()!.toLowerCase()] ||
        "application/octet-stream";
    const source = (rev ? short(rev) : "Working copy") + " / " + path;
    const file = new File([bytes], name, { type });
    return {
      bytes,
      file: { name, source, file, url: "data:" + type + ";base64," + data },
    };
  } catch (error) {
    return { notice: String(error) };
  }
}

async function compare(repo: Repo, path: string, rev: string): Promise<Result> {
  const old = repo.changes.find((x) => x.path === path)?.oldPath;
  const type = kind({ name: leaf(path), url: "" });
  if (type === "File") {
    const diff = await git<{ text: string; binary: boolean }>(
      repo.root,
      "diff",
      rev === ":index"
        ? { path, staged: false }
        : { path, base: rev || undefined },
    );
    if (!diff.binary && diff.text) return { patch: diff.text };
  }
  const [left, right] = await Promise.all([
    rev
      ? load(repo.root, rev === ":index" ? path : old || path, rev)
      : Promise.resolve<Side>({ notice: "No earlier revision." }),
    load(repo.root, path),
  ]);
  const a = left.bytes,
    b = right.bytes;
  if (!a || !b) return { left, right };
  let changed = Math.abs(a.length - b.length),
    offset = Math.min(a.length, b.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      changed++;
      if (i < offset) offset = i;
    }
  }
  const summary = changed
    ? number(changed) +
      " byte positions differ / first at 0x" +
      offset.toString(16)
    : "Identical contents";
  return { left, right, offset: changed ? offset : 0, summary };
}

function Patch({
  text,
  attach,
  path,
}: {
  text: string;
  attach: Props["attach"];
  path: string;
}) {
  const rows = text.slice(0, 1_000_000).split("\n");
  const limited = rows.length > 3000 || text.length > 1_000_000;
  const lines = rows.slice(0, 3000);
  const change = (line: string) =>
    line.startsWith("@@")
      ? "hunk"
      : line.startsWith("+") && !line.startsWith("+++")
        ? "added"
        : line.startsWith("-") && !line.startsWith("---")
          ? "removed"
          : "";
  return (
    <div>
      <div className="row compareAction">
        <small className="grow">
          {limited
            ? "Large patch. Showing a partial preview."
            : lines.filter((l) => change(l) === "added").length +
              " added / " +
              lines.filter((l) => change(l) === "removed").length +
              " removed"}
        </small>
        <button
          className="outline"
          onClick={() =>
            attach(
              localFile(
                new File([text], leaf(path) + ".diff", { type: "text/plain" }),
              ),
            )
          }
        >
          <Paperclip />
          Attach patch
        </button>
      </div>
      <pre className="versionPatch">
        {lines.map((l, i) => (
          <span key={i} className={change(l)}>
            {l + "\n"}
          </span>
        ))}
      </pre>
    </div>
  );
}

function Wipe({ left, right }: { left: Attachment; right: Attachment }) {
  const [percent, set] = useState(50);
  return (
    <div className="imageWipe">
      <div>
        <img src={right.url} alt="Working copy" />
        <img
          src={left.url}
          alt="Earlier version"
          style={{ clipPath: "inset(0 " + (100 - percent) + "% 0 0)" }}
        />
        <i style={{ left: percent + "%" }} />
      </div>
      <input
        aria-label="Image split"
        type="range"
        min="0"
        max="100"
        value={percent}
        onChange={(e) => set(+e.target.value)}
      />
    </div>
  );
}

function Version({
  side,
  title,
  attach,
  offset,
}: {
  side: Side;
  title: string;
  attach: Props["attach"];
  offset: number;
}) {
  const start = Math.floor(offset / 16) * 16;
  return (
    <section>
      <div className="row">
        <strong className="grow">{title}</strong>
        <small>{side.bytes && number(side.bytes.length) + " B"}</small>
      </div>
      {side.notice ? (
        <p>{side.notice}</p>
      ) : (
        side.file && (
          <>
            <Gallery items={[side.file]} attach={attach} />
            {kind(side.file) === "File" && (
              <pre className="hexView">
                {Array.from({ length: 8 }, (_, i) => start + i * 16)
                  .filter((i) => i < side.bytes!.length)
                  .map(
                    (i) =>
                      i.toString(16).padStart(8, "0") +
                      "  " +
                      Array.from(side.bytes!.slice(i, i + 16), (v) =>
                        v.toString(16).padStart(2, "0"),
                      ).join(" "),
                  )
                  .join("\n")}
              </pre>
            )}
          </>
        )
      )}
    </section>
  );
}

export function Compare({ repo, path, rev, attach }: Props) {
  const [history, H] = useState<Commit[]>([]),
    [version, V] = useState(rev ?? (repo.head ? "HEAD" : "")),
    [result, R] = useState<Result>(),
    [error, E] = useState(""),
    [wipe, W] = useState(false),
    [reload, U] = useState(0),
    [historyError, F] = useState("");
  useEffect(() => {
    let active = true;
    F("");
    H([]);
    git<Commit[]>(repo.root, "history", { path, limit: 250, all: true })
      .then((rows) => {
        if (active) H(rows);
      })
      .catch((e) => {
        if (active) F(String(e));
      });
    return () => {
      active = false;
    };
  }, [repo.root, path, repo.head, reload]);
  useEffect(() => {
    V(rev ?? (repo.head ? "HEAD" : ""));
  }, [rev, repo.root, path]);
  useEffect(() => {
    let active = true;
    R(undefined);
    E("");
    compare(repo, path, version)
      .then((data) => {
        if (active) R(data);
      })
      .catch((e) => {
        if (active) E(String(e));
      });
    return () => {
      active = false;
    };
  }, [repo.root, path, version, repo.head, reload]);
  const selected = history.find((c) => c.id === version);
  const staged = repo.changes.some(
    (change) =>
      change.path === path &&
      !change.conflict &&
      /^[AMRCT]$/.test(change.index),
  );
  const a = result?.left?.file,
    b = result?.right?.file;
  const images = a && b && kind(a) === "Image" && kind(b) === "Image";
  return (
    <section className="fileCompare">
      <div className="row">
        <History />
        <strong className="grow">{path}</strong>
        <button title="Refresh comparison" onClick={() => U((n) => n + 1)}>
          <RefreshCw />
        </button>
      </div>
      <div className="revisionBar">
        <label>
          Compare from
          <select
            aria-label="Compare from"
            value={version}
            onChange={(e) => V(e.target.value)}
          >
            {repo.head ? (
              <option value="HEAD">Latest commit / {short(repo.head)}</option>
            ) : (
              <option value="">No commits yet</option>
            )}
            {(staged || rev === ":index") && (
              <option value=":index">Staged version</option>
            )}
            {rev &&
              rev !== "HEAD" &&
              rev !== ":index" &&
              !history.some((c) => c.id === rev) && (
                <option value={rev}>{short(rev)}</option>
              )}
            <optgroup label="Branches">
              {repo.branches.map((x) => {
                const ref =
                  "refs/" + (x.remote ? "remotes/" : "heads/") + x.name;
                return (
                  <option key={ref} value={ref}>
                    {x.name}
                  </option>
                );
              })}
            </optgroup>
            <optgroup label="File history">
              {history.map((c) => (
                <option key={c.id} value={c.id}>
                  {label(c)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <div>
          Compare to
          <div className="row">
            <GitBranch />
            Working copy / {repo.branch || short(repo.head)}
          </div>
        </div>
      </div>
      {historyError && <p role="alert">{historyError}</p>}
      {selected && (
        <small>
          {selected.author} / {new Date(selected.time * 1000).toLocaleString()}
        </small>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !result ? (
        <p role="status">Loading versions...</p>
      ) : result.patch ? (
        <Patch text={result.patch} path={path} attach={attach} />
      ) : (
        <>
          <div className="row compareAction">
            <small className="grow">{result.summary}</small>
            {images && (
              <button
                className="outline"
                aria-pressed={wipe}
                onClick={() => W(!wipe)}
              >
                {wipe ? "Side by side" : "Swipe comparison"}
              </button>
            )}
          </div>
          {images && wipe ? (
            <Wipe left={a} right={b} />
          ) : (
            <div className="versionSides">
              {result.left && (
                <Version
                  side={result.left}
                  title={"Before / " + short(version)}
                  attach={attach}
                  offset={result.offset || 0}
                />
              )}
              {result.right && (
                <Version
                  side={result.right}
                  title="Working copy"
                  attach={attach}
                  offset={result.offset || 0}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
