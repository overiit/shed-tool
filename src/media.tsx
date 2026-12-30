import { Pop } from "./controls";
import { CodePreview, EditorOpen } from "./code";
import { GitBranch, MessageSquare, FolderPlus } from "lucide-react";
import { createContext, useContext } from "react";
import { useRef, useEffect, useState } from "react";
import {
  Folder,
  FileText,
  Box,
  FileImage,
  Film,
  AudioLines,
  Download,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  X,
} from "lucide-react";
import { AttachIcon } from "./chat-actions";
import { Model, ModelTile } from "./model";
import { readAttachment } from "./native";
import { usePreview } from "./media-version";
export type Mark = {
  label: string;
  x?: number;
  y?: number;
  time?: number;
  part?: string;
  note?: string;
};
export type Attachment = {
  task?: { id: string; title: string; body: string; creator?: string };
  prompt?: import("./prompts").SavedPrompt;
  folder?: boolean;
  mark?: Mark;
  name: string;
  url: string;
  file?: File;
  source?: string;
};

let dragging: Attachment[] | undefined;
export function draggableFile(a: Attachment, group: Attachment[] = [a]) {
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      dragging = group;
      e.dataTransfer.setData("application/x-shed-file", a.name);
      e.dataTransfer.effectAllowed = "copy";
    },
    onDragEnd: () => {
      dragging = undefined;
    },
  };
}
export function dropped(
  e: React.DragEvent,
  add: (a: Attachment) => void,
  files: (f: FileList) => void,
) {
  e.preventDefault();
  e.stopPropagation();
  if (dragging && e.dataTransfer.types.includes("application/x-shed-file"))
    dragging.forEach(add);
  else files(e.dataTransfer.files);
}
function TextPreview({ item }: { item: Attachment }) {
  const [text, T] = useState("Loading...");
  useEffect(() => {
    const control = new AbortController();
    const load = async () => {
      const limit = 128000;
      let text = "",
        truncated = false;
      if (item.file) {
        text = await item.file.slice(0, limit).text();
        truncated = item.file.size > limit;
      } else {
        const response = await fetch(item.url, { signal: control.signal });
        if (!response.ok || !response.body) throw Error();
        const reader = response.body.getReader(),
          decoder = new TextDecoder();
        let remaining = limit;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          text += decoder.decode(value.subarray(0, remaining), {
            stream: true,
          });
          remaining -= value.length;
          if (remaining < 0) {
            truncated = true;
            await reader.cancel();
            break;
          }
        }
        text += decoder.decode();
      }
      if (!control.signal.aborted)
        T(text + (truncated ? "\n[Preview limited to 128 KB]" : ""));
    };
    load().catch(() => {
      if (!control.signal.aborted) T("Preview unavailable");
    });
    return () => control.abort();
  }, [item.url]);
  return <CodePreview text={text} path={item.source || item.name} />;
}
export const Routes = createContext<(a: Attachment, target: string) => void>(
  () => {},
);
export function Destination({
  item,
  primary = false,
}: {
  item: Attachment;
  primary?: boolean;
}) {
  const route = useContext(Routes);
  return (
    <Pop title="Attach elsewhere" cls={primary ? "primary" : ""} label={null}>
      {(close) => (
        <>
          {["chat", "worktree", "project"].map((target, i) => {
            const Icon = [MessageSquare, GitBranch, FolderPlus][i];
            return (
              <button
                type="button"
                key={i}
                onClick={() => {
                  close();
                  route(item, target);
                }}
              >
                <Icon />
                Start in new {target === "worktree" ? "workspace" : target}
              </button>
            );
          })}
        </>
      )}
    </Pop>
  );
}
export function kind(a: Attachment) {
  const type = a.file?.type || "";
  if (/\.(glb|gltf|obj|stl)$/i.test(a.name)) return "Model";
  if (
    type.startsWith("audio/") ||
    /\.(mp3|wav|flac|m4a|opus|oga|aac|ogg|weba)$/i.test(a.name)
  )
    return "Audio";
  if (
    type.startsWith("video/") ||
    /\.(mp4|webm|mov|avi|mkv|ogv|m4v)$/i.test(a.name)
  )
    return "Video";
  if (
    type.startsWith("image/") ||
    /\.(png|jpe?g|bmp|webp|gif|avif|ico)$/i.test(a.name)
  )
    return "Image";
  return "File";
}
export function FileIcon({ item }: { item: Attachment }) {
  if (item.folder) return <Folder />;
  const Icon = {
    Image: FileImage,
    Video: Film,
    Audio: AudioLines,
    File: FileText,
    Model: Box,
  }[kind(item)];
  return <Icon />;
}
export function PreviewImage({ item }: { item: Attachment }) {
  const preview = usePreview(item);
  if (preview && kind(item) === "Image")
    return <img draggable={false} src={preview.url} loading="lazy" alt="" />;
  if (preview && kind(item) === "Model")
    return <ModelTile key={preview.url} item={preview} />;
  return <FileIcon item={item} />;
}
function Waveform({
  onPick,
  item,
  audio,
}: {
  item: Attachment;
  audio: HTMLAudioElement | null;
  onPick?: () => void;
}) {
  const [peaks, set] = useState<number[]>([]),
    [time, seek] = useState(0);
  useEffect(() => {
    let closed = false;
    async function read() {
      if ((item.file?.size ?? 0) > 16 * 1024 * 1024) return;
      const data = await (item.file ?? (await fetch(item.url))).arrayBuffer();
      if (closed) return;
      const ctx = new OfflineAudioContext(1, 1, 16000);
      const buffer = await ctx.decodeAudioData(data);
      if (closed) return;
      const samples = buffer.getChannelData(0),
        stride = Math.max(1, Math.floor(samples.length / 144));
      const bars = Array.from({ length: 144 }, (_, i) => {
        let peak = 0;
        for (
          let j = i * stride;
          j < Math.min(samples.length, (i + 1) * stride);
          j++
        )
          peak = Math.max(peak, Math.abs(samples[j]));
        return peak;
      });
      const max = Math.max(...bars, 0.0001);
      set(bars.map((x) => Math.max(3, Math.sqrt(x / max) * 98)));
    }
    read().catch(() => {});
    return () => {
      closed = true;
    };
  }, [item]);
  useEffect(() => {
    if (!audio) return;
    const update = () => seek((100 * audio.currentTime) / audio.duration || 0);
    audio.addEventListener("timeupdate", update);
    return () => audio.removeEventListener("timeupdate", update);
  }, [audio]);
  return peaks.length ? (
    <div className="peaks row">
      <b style={{ left: time + "%" }} />
      {peaks.map((h, i) => (
        <i
          key={i}
          style={{
            height: h + "%",
            opacity: (i * 100) / 144 < time ? 1 : 0.55,
          }}
        />
      ))}
      <input
        aria-label="Seek waveform"
        onPointerUp={onPick}
        type="range"
        min="0"
        max="100"
        step=".1"
        value={time}
        onChange={(e) => {
          if (audio && Number.isFinite(audio.duration)) {
            seek(+e.target.value);
            audio.currentTime = (+e.target.value / 100) * audio.duration;
          }
        }}
      />
    </div>
  ) : null;
}
export function point(e: React.MouseEvent<HTMLElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width,
    y = (e.clientY - r.top) / r.height;
  return {
    x,
    y,
    label: Math.round(x * 100) + "%, " + Math.round(y * 100) + "%",
  };
}
export function FeedbackPin({ mark }: { mark?: Mark }) {
  return mark?.x != null && mark.y != null ? (
    <i style={{ left: mark.x * 100 + "%", top: mark.y * 100 + "%" }} />
  ) : null;
}
export function useFeedback(
  item: Attachment,
  attach?: (item: Attachment) => void,
) {
  const [mark, setMark] = useState<Mark | undefined>(item.mark),
    [note, setNote] = useState(""),
    [editing, edit] = useState(false);

  function pick(m: Mark) {
    setMark(m);
    edit(true);
  }
  const form =
    editing && mark && attach ? (
      <form
        className="feedback row"
        onSubmit={(e) => {
          e.preventDefault();
          attach({ ...item, mark: { ...mark, note: note.trim() } });
          setNote("");
          edit(false);
          setMark(item.mark);
        }}
      >
        <strong>{mark.label}</strong>
        <input
          autoFocus
          aria-label="Feedback"
          placeholder="Add feedback..."
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button type="submit" className="primary">
          Attach
        </button>
        <Destination item={{ ...item, mark: { ...mark, note: note.trim() } }} />
        <button
          type="button"
          title="Cancel feedback"
          onClick={() => {
            setNote("");
            edit(false);
            setMark(item.mark);
          }}
        >
          <X />
        </button>
      </form>
    ) : null;
  return { mark, pick, editing, form };
}
function Player({
  item,
  preview,
  attach,
}: {
  item: Attachment;
  preview: Attachment;
  attach?: (item: Attachment) => void;
}) {
  const { mark, pick, editing, form } = useFeedback(item, attach);
  const video = useRef<HTMLVideoElement>(null);
  const [pinning, pin] = useState(false);
  const [onFrame, showPin] = useState(true);
  function timestamp(media: HTMLMediaElement) {
    media.pause();
    const time = media.currentTime;
    const ticks = Math.round(time * 100);
    return {
      time,
      label:
        Math.floor(ticks / 6000) +
        ":" +
        ((ticks % 6000) / 100).toFixed(2).padStart(5, "0"),
    };
  }
  const saved = item.mark && (
    <p className="savedNote">
      {item.mark.label} / {item.mark.note || "Attached reference"}
    </p>
  );

  const [error, setError] = useState(""),
    [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const type = kind(item);
  const onError = () => setError(preview.url);
  const solo = (e: React.SyntheticEvent<HTMLMediaElement>) =>
    document.querySelectorAll<HTMLMediaElement>("audio,video").forEach((el) => {
      if (el !== e.currentTarget) el.pause();
    });
  if (error && error === preview.url)
    return (
      <p role="status">
        This browser can't decode {item.name}. Download the original or try{" "}
        {type === "Audio"
          ? "WAV or MP3"
          : type === "Video"
            ? "WebM or H.264 MP4"
            : "PNG or JPEG"}
        .
      </p>
    );
  switch (type) {
    case "Video":
      return (
        <>
          <div className="pinImage videoFrame" data-pinning={pinning}>
            <video
              ref={video}
              onLoadedMetadata={(e) => {
                if (item.mark?.time)
                  e.currentTarget.currentTime = item.mark.time;
              }}
              aria-label={item.name}
              controls={!pinning}
              playsInline
              preload="metadata"
              src={preview.url}
              onError={onError}
              onPlay={(e) => {
                showPin(false);
                solo(e);
              }}
              onPause={(e) =>
                showPin(
                  Math.abs(e.currentTarget.currentTime - (mark?.time ?? 0)) <
                    0.01,
                )
              }
              onSeeked={(e) =>
                showPin(
                  e.currentTarget.paused &&
                    Math.abs(e.currentTarget.currentTime - (mark?.time ?? 0)) <
                      0.01,
                )
              }
              onClick={(e) => {
                if (!pinning) return;
                const pos = point(e),
                  t = timestamp(e.currentTarget);
                pick({ ...pos, ...t, label: t.label + " / " + pos.label });
                showPin(true);
                pin(false);
              }}
            />
            {!pinning && onFrame && <FeedbackPin mark={mark} />}
          </div>
          {attach && !editing && (
            <div className="row">
              {!pinning && (
                <button
                  className="timestamp"
                  onClick={() => pick(timestamp(video.current!))}
                >
                  Attach current timestamp
                </button>
              )}
              <button
                className="timestamp"
                onClick={() => {
                  video.current!.pause();
                  pin(!pinning);
                }}
              >
                {pinning ? "Cancel pin" : "Pin frame"}
              </button>
              {pinning && <small>Click a spot on the video</small>}
            </div>
          )}
          {form}
          {saved}
        </>
      );
    case "Audio":
      return (
        <>
          <div className="sound">
            <Waveform
              key={preview.url}
              item={preview}
              audio={audio}
              onPick={
                attach && audio ? () => pick(timestamp(audio)) : undefined
              }
            />
            <audio
              aria-label={item.name}
              controls
              preload="metadata"
              src={preview.url}
              ref={setAudio}
              onLoadedMetadata={(e) => {
                if (item.mark?.time)
                  e.currentTarget.currentTime = item.mark.time;
              }}
              onError={onError}
              onPlay={solo}
            />
          </div>
          {attach && audio && !editing && (
            <button
              className="timestamp"
              onClick={() => pick(timestamp(audio))}
            >
              Attach current timestamp
            </button>
          )}
          {form}
          {saved}
        </>
      );
    case "Model":
      return (
        <>
          <Model
            key={preview.url}
            item={preview}
            pick={attach ? (part) => pick({ part, label: part }) : undefined}
          />
          {attach && !editing && (
            <small className="hint">
              Click a part to comment / Drag to rotate
            </small>
          )}
          {form}
          {saved}
        </>
      );
    case "Image":
      return (
        <>
          <div className="pinImage">
            <img
              {...draggableFile(item)}
              className="still"
              alt={item.name}
              src={preview.url}
              onError={onError}
              onClick={(e) => {
                if (!attach) return;
                pick(point(e));
              }}
            />
            <FeedbackPin mark={mark} />
          </div>
          {attach && !editing && (
            <small className="hint">
              Click anywhere on the image to comment
            </small>
          )}
          {form}
          {saved}
        </>
      );
    default:
      if (item.folder) return <p>Folder reference / {item.source}</p>;
      if (item.task)
        return <div className="promptSnapshot">{item.task.body}</div>;
      if (item.prompt)
        return <div className="promptSnapshot">{item.prompt.body}</div>;
      if (
        /\.(md|txt|gd|tscn|tres|godot|gdshader|json|rs|ts|tsx|js|jsx|html|xml|sh|cs|py|cpp|h|c|go|toml|ya?ml|css|csv|ini|cfg|log|sql)$/i.test(
          item.name,
        ) &&
        (item.file || item.url.startsWith("data:text/plain") || !!item.source)
      )
        return <TextPreview item={preview} />;
      return (
        <p>
          {/\.blend$/i.test(item.name)
            ? "Open this source in Blender. Export a GLB to rotate it here."
            : "No inline preview for this file. Download the original to open it locally."}
        </p>
      );
  }
}
type Props = {
  items: Attachment[];
  attach?: (item: Attachment) => void;
  open?: (item: Attachment) => void;
};
function DownloadFile({ item }: { item: Attachment }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save() {
    setBusy(true);
    setFailed(false);
    try {
      const file = await readAttachment(item);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = item.name;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {failed && <span role="alert">File unavailable. Try again.</span>}
      <button
        type="button"
        title="Download"
        disabled={busy}
        aria-busy={busy}
        onClick={save}
      >
        <Download />
      </button>
    </>
  );
}

export function Gallery({ items, attach, open }: Props) {
  const openFile = useContext(EditorOpen);
  const [index, select] = useState(0);
  const item = items[index] ?? items[0];
  const preview = usePreview(item);
  return (
    <figure className="gallery">
      {items.length > 1 && (
        <div className="row mediaTabs">
          {items.map((a, i) => (
            <button
              key={i}
              {...draggableFile(a)}
              title={a.name}
              aria-pressed={i === index}
              onClick={(e) => {
                const panel = e.currentTarget.closest("figure");
                select(i);
                requestAnimationFrame(() =>
                  panel?.scrollIntoView({ block: "nearest" }),
                );
              }}
            >
              <PreviewImage item={a} />
              {kind(a)}
              {items.filter((x) => kind(x) === kind(a)).length > 1
                ? " " + (i + 1)
                : ""}
            </button>
          ))}
        </div>
      )}
      {preview && (
        <Player
          key={index + ":" + item.url}
          item={item}
          preview={preview}
          attach={attach}
        />
      )}
      <figcaption {...draggableFile(item)} className="row">
        <FileIcon item={item} />
        <span
          title={item.source ?? item.name}
          onClick={(e) => {
            if (item.source && !item.file && (e.ctrlKey || e.metaKey))
              openFile?.(item.source);
          }}
        >
          {item.name}
          {item.source?.startsWith("Take")
            ? " / " + item.source.split(" / ")[0]
            : ""}
        </span>
        <div className="grow" />
        {openFile &&
          open &&
          !item.file &&
          item.source &&
          kind(item) === "File" && (
            <button
              title="Open in Files"
              onClick={() => openFile(item.source!)}
            >
              Edit
            </button>
          )}
        {open && (
          <button title="Expand preview" onClick={() => open(item)}>
            <Maximize2 />
          </button>
        )}
        {attach && (
          <span className="row routePair">
            <button title="Attach to next message" onClick={() => attach(item)}>
              <AttachIcon />
            </button>
            <Destination item={item} />
          </span>
        )}
        {!item.folder && preview && (
          <DownloadFile key={preview.url} item={preview} />
        )}
      </figcaption>
    </figure>
  );
}
export function Preview({
  item: initial,
  items,
  close,
  attach,
}: {
  attach?: (item: Attachment) => void;
  item: Attachment;
  items?: Attachment[];
  close: () => void;
}) {
  const [picked, pick] = useState(initial);
  const files =
    initial.url &&
    !initial.mark &&
    items?.length &&
    items.some((a) => a.url === initial.url)
      ? items
      : [initial];
  const index = Math.max(
    0,
    files.findIndex((a) => a.url === picked.url),
  );
  const item = picked.url === files[index].url ? picked : files[index];
  const move = (d: number) =>
    pick(files[(index + d + files.length) % files.length]);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [index]);
  const openFile = useContext(EditorOpen);
  return (
    <dialog
      className="mediaDialog"
      aria-label="File preview"
      onKeyDown={(e) => {
        if (
          files.length < 2 ||
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          (e.target as HTMLElement).closest(
            "input,textarea,select,video,audio,canvas,[contenteditable]",
          )
        )
          return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="row">
        <strong>{item.task?.title ?? item.prompt?.title ?? item.name}</strong>
        {files.length > 1 && (
          <>
            <button title="Previous asset" onClick={() => move(-1)}>
              <ChevronLeft />
            </button>
            <small>
              {index + 1} / {files.length}
            </small>
            <button title="Next asset" onClick={() => move(1)}>
              <ChevronRight />
            </button>
          </>
        )}
        {openFile && !item.file && item.source && kind(item) === "File" && (
          <button
            onClick={() => {
              close();
              openFile(item.source!);
            }}
          >
            Open in Files
          </button>
        )}
        <div className="grow" />
        <button title="Close" onClick={close}>
          <X />
        </button>
      </div>
      <Gallery key={item.url} items={[item]} attach={attach} />
      {files.length > 1 && (
        <div className="previewStrip row" ref={strip}>
          {files.map((a, i) => (
            <button
              key={i}
              title={a.name}
              aria-pressed={i === index}
              onClick={() => pick(a)}
            >
              <PreviewImage item={a} />
            </button>
          ))}
        </div>
      )}
    </dialog>
  );
}
