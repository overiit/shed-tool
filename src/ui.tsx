import { Composer } from "./chat";
import { newChat, lanes } from "./state";
import { Blocks } from "./blocks";
import { localFile } from "./files";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { X, Paperclip, FolderOpen, Check } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  type Attachment,
  kind,
  FileIcon,
  draggableFile,
  PreviewImage,
} from "./media";
import { leaf } from "./native";
export function Modal({
  title,
  close,
  children,
  wide = false,
  locked = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdrop = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className={"surfaceDialog" + (wide ? " large" : "")}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
      ref={ref}
      aria-label={title}
      onPointerDown={(e) => {
        backdrop.current = e.button === 0 && e.target === ref.current;
      }}
      onPointerCancel={() => {
        backdrop.current = false;
      }}
      onClick={(e) => {
        const dismiss = backdrop.current && !locked && e.target === ref.current;
        backdrop.current = false;
        if (dismiss) close();
      }}
    >
      <div className="dialogbody">
        <header className="row">
          <h2 className="grow">{title}</h2>
          <button type="button" disabled={locked} title="Close" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function Resize({
  name,
  size,
  min = 220,
  max = 680,
  set,
  reverse = false,
  vertical = false,
}: {
  name: string;
  size: number;
  min?: number;
  max?: number;
  set: (n: number) => void;
  reverse?: boolean;
  vertical?: boolean;
}) {
  const origin = useRef(0);
  const change = (n: number) =>
    set(Math.round(Math.min(max, Math.max(min, n))));
  return (
    <div
      tabIndex={0}
      role="separator"
      aria-label={name}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuemax={max}
      className={
        "handle " +
        (vertical ? "horizontal" : reverse ? "leftEdge" : "rightEdge")
      }
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        origin.current =
          (vertical ? e.clientY : e.clientX) - (reverse ? -size : size);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          change(
            ((vertical ? e.clientY : e.clientX) - origin.current) *
              (reverse ? -1 : 1),
          );
      }}
      onKeyDown={(e) => {
        if (e.key.startsWith("Arrow")) {
          e.preventDefault();
          change(
            size +
              (["ArrowUp", "ArrowLeft"].includes(e.key) ? -16 : 16) *
                (reverse ? -1 : 1),
          );
        }
      }}
    />
  );
}
export function Chips({
  items,
  remove,
  show,
}: {
  items: Attachment[];
  remove?: (i: number) => void;
  show: (a: Attachment) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="attachments">
      {items.map((a, i) => (
        <div className="draftFile row" key={i}>
          <button
            type="button"
            {...draggableFile(a)}
            title={a.source || a.name}
            onClick={() => show(a)}
          >
            {kind(a) === "Image" ? (
              <PreviewImage item={a} />
            ) : (
              <FileIcon item={a} />
            )}
            <span>
              {a.name}
              {a.mark && (
                <small>
                  {a.mark.label} {a.mark.note}
                </small>
              )}
            </span>
          </button>
          {remove && (
            <button
              type="button"
              title={"Remove " + a.name}
              onClick={() => remove(i)}
            >
              <X />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
export function License({ done }: { done: () => void }) {
  const [key, K] = useState(""),
    [free, F] = useState(false);
  return (
    <section className="welcome">
      <img src="/shed.svg" alt="" width="58" />
      <h1>Welcome to Shed</h1>
      <p>
        Use Shed free for noncommercial projects, or enter a commercial license.
      </p>
      <input
        aria-label="Commercial license"
        placeholder="Commercial license key"
        value={key}
        onChange={(e) => K(e.target.value)}
      />
      <label className="row">
        <input
          type="checkbox"
          checked={free}
          onChange={(e) => F(e.target.checked)}
        />
        I agree to use Shed for noncommercial work only.
      </label>
      <small>
        Early access accepts any nonempty key. Keys are not sent, stored or
        redeemed.
      </small>
      <button
        className="primary"
        disabled={!free && !key.trim()}
        onClick={() => {
          localStorage.setItem(
            "shed.mode",
            key.trim() ? "commercial" : "noncommercial",
          );
          done();
        }}
      >
        <Check />
        Continue
      </button>
    </section>
  );
}
export function Projects({
  recent,
  choose,
}: {
  recent: string[];
  choose: (path: string, op: string, url?: string) => Promise<void>;
}) {
  const [path, P] = useState(""),
    [url, U] = useState(""),
    [op, O] = useState("open"),
    [busy, B] = useState(false),
    [error, E] = useState("");
  async function submit(root: string, mode: string) {
    B(true);
    E("");
    try {
      await choose(root, mode, url);
    } catch (e) {
      E(String(e));
    } finally {
      B(false);
    }
  }
  return (
    <div className="projectForm">
      <div className="seg row">
        {["open", "init", "clone"].map((mode, i) => (
          <button key={mode} aria-pressed={mode === op} onClick={() => O(mode)}>
            {["Open folder", "Create project", "Clone"][i]}
          </button>
        ))}
      </div>
      {op === "clone" && (
        <input
          aria-label="Git remote"
          value={url}
          onChange={(e) => U(e.target.value)}
          placeholder="Git URL"
        />
      )}
      <div className="row">
        <input
          value={path}
          aria-label="Project folder"
          placeholder="Local folder"
          onKeyDown={(e) => {
            if (e.key === "Enter" && path && !busy) void submit(path, op);
          }}
          onChange={(e) => P(e.target.value)}
        />
        <button
          title="Choose folder"
          onClick={async () => {
            const folder = await open({ directory: true });
            if (folder) P(folder);
          }}
        >
          <FolderOpen />
        </button>
      </div>
      <small>
        Open only projects you trust. Git hooks, project tools and local agents
        can execute code on this machine.
      </small>
      <button
        className="primary"
        disabled={busy || !path.trim() || (op === "clone" && !url)}
        onClick={() => submit(path, op)}
      >
        {busy
          ? "Opening..."
          : op === "init"
            ? "Create repository"
            : op === "clone"
              ? "Clone repository"
              : "Open project"}
      </button>
      {error && <p role="alert">{error}</p>}
      {recent.length > 0 && <h3>Recent projects</h3>}
      {recent.map((root) => (
        <button
          key={root}
          disabled={busy}
          className="choice"
          onClick={() => submit(root, "open")}
        >
          <FolderOpen />
          <span>
            {leaf(root)}
            <small>{root}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
export function Design() {
  const [choice, C] = useState("Active"),
    [sample] = useState(() => newChat("design")),
    [busy, B] = useState(false),
    [modal, M] = useState(false),
    [width, W] = useState(280),
    [status, S] = useState(lanes[0]),
    [doc, D] = useState(
      "## Lighting review\n\nCompare the dining room before and after sunset.",
    ),
    [, render] = useState(0);
  const refresh = () => render((n) => n + 1);
  return (
    <div className="design">
      <h1>Shed interface</h1>
      <p>Graphite surfaces, amber actions and blue conversation links.</p>
      <div className="row">
        {[
          "side",
          "bg",
          "surface",
          "raised",
          "stroke",
          "text",
          "accent",
          "discussion",
        ].map((name) => (
          <div key={name}>
            <div
              style={{
                background: "var(--" + name + ")",
                width: 65,
                height: 56,
                border: "1px solid var(--stroke)",
              }}
            />
            {name}
          </div>
        ))}
      </div>
      <h2>Controls</h2>
      {["", "outline", "primary"].map((cls) => (
        <div className="row" key={cls}>
          {["Default", "Hover", "Focus", "Pressed", "Disabled", "Loading"].map(
            (s) => (
              <button
                className={cls + " sample" + s}
                key={s}
                disabled={s === "Disabled" || s === "Loading"}
                aria-pressed={s === "Pressed"}
              >
                {s}
              </button>
            ),
          )}
        </div>
      ))}
      <div className="seg row">
        {["Active", "Inactive"].map((s) => (
          <button key={s} aria-pressed={choice === s} onClick={() => C(s)}>
            {s}
          </button>
        ))}
      </div>
      <input placeholder="Search files" />
      <input aria-invalid defaultValue="Invalid input" />
      <p role="alert">Choose an existing folder.</p>
      <h2>Chat</h2>
      <p>
        Local preview. Send switches the composer to its running state without
        starting an agent.
      </p>
      <Composer
        chat={sample}
        branch="design"
        refresh={refresh}
        busy={busy}
        stop={() => B(false)}
        send={() => B(true)}
        preview={() => M(true)}
      />
      <button
        className="outline"
        onClick={() => {
          sample.attachments.push(
            localFile(new File(["Test scene"], "kitchen.tscn")),
          );
          refresh();
        }}
      >
        <Paperclip />
        Sample attachment
      </button>
      <h2>Tasks and documents</h2>
      <div className="row">
        {lanes.map((lane) => (
          <button
            key={lane}
            aria-pressed={status === lane}
            onClick={() => S(lane)}
          >
            {lane}
          </button>
        ))}
      </div>
      <Blocks
        value={doc}
        label="Edit sample"
        change={D}
        files={(files) => {
          sample.attachments.push(...files.map(localFile));
          refresh();
        }}
      />
      <h2>Layout and dialogs</h2>
      <div
        style={{
          position: "relative",
          background: "var(--raised)",
          padding: 14,
          width,
          maxWidth: "100%",
        }}
      >
        Panel / {width}px
        <Resize name="Preview width" size={width} set={W} />
      </div>
      <button className="outline" onClick={() => M(true)}>
        Open sample dialog
      </button>
      {modal && (
        <Modal title="Review work" close={() => M(false)}>
          <p>{status}</p>
          <code>feature/lighting</code>
          <button className="primary" onClick={() => M(false)}>
            Done
          </button>
        </Modal>
      )}
    </div>
  );
}
