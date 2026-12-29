import { useDownload, downloadFolder } from "./Download";
import { UserRound, BriefcaseBusiness, ChevronRight } from "lucide-react";
import { Composer } from "./chat";
import { newChat, lanes } from "./state";
import { Blocks } from "./blocks";
import { localFile } from "./files";
import { projectName, projectLocation, type ProjectRef } from "./projects";
import { useServerNames } from "./server-labels";
import { LocationText } from "./ProjectLocations";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { EditorOpen } from "./code";
import {
  X,
  FolderOpen,
  Plus,
  GitBranch,
  BookOpenText,
  LaptopMinimal,
  Server,
  Check,
} from "lucide-react";
import { AttachIcon } from "./chat-actions";
import { open } from "@tauri-apps/plugin-dialog";
import { type Attachment, draggableFile, PreviewImage } from "./media";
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
        if (e.target !== e.currentTarget) return;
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
  const openFile = useContext(EditorOpen);
  if (!items.length) return null;
  return (
    <div className="attachments">
      {items.map((a, i) => (
        <div className="draftFile row" key={i}>
          <button
            type="button"
            {...draggableFile(a)}
            title={a.source || a.name}
            onClick={(e) =>
              openFile && a.source && !a.file && (e.ctrlKey || e.metaKey)
                ? openFile(a.source)
                : show(a)
            }
          >
            {a.prompt || a.task ? <BookOpenText /> : <PreviewImage item={a} />}
            <span>
              {a.task?.title ?? a.prompt?.title ?? a.name}
              {a.task && (
                <small>Task{a.task.creator && " / " + a.task.creator}</small>
              )}
              {a.prompt && <small>Prompt</small>}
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
  const [key, setKey] = useState(""),
    [commercial, setCommercial] = useState(false);
  const finish = (mode: string) => {
    localStorage.setItem("shed.mode", mode);
    done();
  };
  return (
    <section className="welcome licenseChoice">
      <img src="/shed.svg" width="64" alt="" />
      <h1>
        {commercial ? "Enter your commercial code" : "How will you use Shed?"}
      </h1>
      {commercial ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim()) finish("commercial");
          }}
        >
          <input
            autoFocus
            aria-label="Commercial license"
            placeholder="Commercial license code"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <small>
            Early access accepts any nonempty code. Codes are not stored or
            redeemed.
          </small>
          <div className="row">
            <button type="button" onClick={() => setCommercial(false)}>
              Back
            </button>
            <button className="primary" disabled={!key.trim()}>
              Continue
            </button>
          </div>
        </form>
      ) : (
        <>
          <button
            className="modeOption"
            aria-label="Use personally"
            onClick={() => finish("noncommercial")}
          >
            <UserRound />
            <span>
              <strong>Personally</strong>
              <small>Continue free for noncommercial work</small>
            </span>
            <ChevronRight />
          </button>
          <button
            className="modeOption"
            aria-label="Use commercially"
            onClick={() => setCommercial(true)}
          >
            <BriefcaseBusiness />
            <span>
              <strong>Commercially</strong>
              <small>Enter a license code for business use</small>
            </span>
            <ChevronRight />
          </button>
          <small>You can change this later in Settings.</small>
        </>
      )}
    </section>
  );
}
export function Projects({
  remove,
  recent,
  choose,
  active,
}: {
  active?: string;
  remove: (path: string) => Promise<void>;
  recent: ProjectRef[];
  choose: (
    path: string,
    op: string,
    url?: string,
    resume?: boolean,
  ) => Promise<void>;
}) {
  const [path, P] = useState(""),
    [url, U] = useState(""),
    [op, O] = useState("open"),
    [busy, B] = useState(false),
    [error, E] = useState("");
  useServerNames();
  const valid = !!path.trim() && (op !== "clone" || !!url.trim());
  const transfer = useDownload(path, op === "clone");
  async function submit(root: string, mode: string, resume = false) {
    B(true);
    E("");
    try {
      if (mode === "clone") {
        await transfer.download(root.trim(), url.trim());
        O("open");
        U("");
        await choose(root.trim(), "open", undefined, resume);
      } else await choose(root, mode, undefined, resume);
    } catch (e) {
      E(String(e));
    } finally {
      B(false);
    }
  }
  return (
    <div className="projectForm">
      <h3 className="row">
        <LaptopMinimal /> This computer
      </h3>
      <div className="seg row">
        {["open", "init", "clone"].map((mode, i) => (
          <button
            key={mode}
            disabled={busy}
            aria-pressed={mode === op}
            onClick={() => O(mode)}
          >
            {[<FolderOpen />, <Plus />, <GitBranch />][i]}
            {["Open folder", "Create project", "Clone"][i]}
          </button>
        ))}
      </div>
      {op === "clone" && (
        <input
          aria-label="Git remote"
          disabled={busy}
          autoComplete="off"
          value={url}
          onChange={(e) => U(e.target.value)}
          placeholder="Git URL"
        />
      )}
      <div className="row">
        <input
          value={path}
          aria-label="Project folder"
          disabled={busy}
          placeholder={
            op === "init"
              ? "Existing or new project folder"
              : op === "clone"
                ? "Destination folder"
                : "Local folder"
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && valid && !busy) void submit(path, op);
          }}
          onChange={(e) => P(e.target.value)}
        />
        <button
          title="Choose folder"
          disabled={busy}
          onClick={async () => {
            const folder = await open({ directory: true });
            if (folder)
              P(op === "clone" ? downloadFolder(folder, url) : folder);
          }}
        >
          <FolderOpen />
        </button>
      </div>
      {transfer.indicator}
      <small>
        {op === "init"
          ? "Shed will initialize Git in this folder and create it if needed. "
          : ""}
        Chats and tasks stay local. Open only projects you trust. Git hooks,
        project tools and local agents can execute code on this machine.
      </small>
      {!transfer.active && (
        <button
          className="primary"
          disabled={busy || !valid}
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
      )}
      {error && <p role="alert">{error}</p>}
      {recent.length > 0 && <h3>Recent projects</h3>}
      {recent.map((ref) => (
        <div className="row recentRow" key={ref.id}>
          <button
            disabled={busy}
            className="choice"
            onClick={() => submit(ref.id, "profile", true)}
          >
            {ref.server ? <Server /> : <LaptopMinimal />}
            <span className="grow">
              {projectName(ref)}
              <small>
                <LocationText value={projectLocation(ref)} /> / {ref.path}
              </small>
            </span>
            {active === ref.id && <Check aria-label="Current project" />}
          </button>
          <button
            title={"Remove " + projectName(ref) + " from Shed"}
            disabled={busy}
            onClick={async () => {
              B(true);
              try {
                await remove(ref.id);
              } catch (e) {
                E(String(e));
              } finally {
                B(false);
              }
            }}
          >
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}
export function Specimens({ section }: { section: string }) {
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
      {(section === "All" || section === "Foundations") && (
        <>
          {" "}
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
        </>
      )}
      {(section === "All" || section === "Controls") && (
        <>
          {" "}
          <h2>Controls</h2>
          {["", "outline", "primary"].map((cls) => (
            <div className="row" key={cls}>
              {[
                "Default",
                "Hover",
                "Focus",
                "Pressed",
                "Disabled",
                "Loading",
              ].map((s) => (
                <button
                  className={cls + " sample" + s}
                  key={s}
                  disabled={s === "Disabled" || s === "Loading"}
                  aria-pressed={s === "Pressed"}
                >
                  {s}
                </button>
              ))}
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
        </>
      )}
      {(section === "All" || section === "Composer") && (
        <>
          {" "}
          <h2>Chat</h2>
          <p>
            Local preview. Send switches the composer to its running state
            without starting an agent.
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
            <AttachIcon />
            Sample attachment
          </button>
        </>
      )}
      {(section === "All" || section === "Tasks and documents") && (
        <>
          {" "}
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
        </>
      )}
      {(section === "All" || section === "Layout and dialogs") && (
        <>
          {" "}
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
        </>
      )}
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
