import { localFile } from "./files";
import { verifyModel, objectPath, type ModelPart } from "./model-part";
import { useEffect, useRef, useState } from "react";
import { Check, GitBranch, Square, X } from "lucide-react";
import { AttachIcon } from "./chat-actions";
import { chipsForThread } from "./context";
import { Gallery, kind, PreviewImage, type Attachment } from "./media";
import {
  pinsFor,
  slot,
  draftKey,
  imageFor,
  type NoteView,
  type Pin,
  noteMark,
  pinLabel,
} from "./pins";
import type { Chat, Message } from "./state";
import type { Workspace } from "./session";

type Select = (view?: NoteView) => void;
export function NoteLinks({
  parent,
  rows,
  ws,
  select,
}: {
  parent: Message;
  rows: Message[];
  ws: Workspace;
  select: Select;
}) {
  const views = new Map<string, NoteView>();
  const { thread, id } = parent;
  for (const row of rows) {
    if (row.parent !== id || !row.pin || row.thread !== thread) continue;
    const { name, image } = row.pin;
    const view = { thread, parent: id, name, image, active: row.id };
    const key = JSON.stringify([image, name]);
    if (!views.has(key)) views.set(key, view);
  }
  const drafts = Object.values(ws.p.replies).flatMap(({ photo }) =>
    photo?.thread === thread && photo.parent === id ? [photo] : [],
  );
  if (!views.size && !drafts.length) return null;
  return (
    <div className="noteLinks row">
      {drafts.map((view) => (
        <button key={draftKey(view)} onClick={() => select(view)}>
          {view.active ? "Resume reply" : "Resume note"}
          {(view.draft?.object || view.draft?.time !== undefined) &&
            " at " + pinLabel(view.draft)}{" "}
          / {view.name}
        </button>
      ))}
      {[...views.values()].map((view) => {
        const count = pinsFor(rows, view).length;
        return (
          <button key={view.active} onClick={() => select(view)}>
            {count} {count === 1 ? "note" : "notes"} / {view.name}
          </button>
        );
      })}
    </div>
  );
}
export function photoNotes(
  parent: Message,
  rows: Message[],
  current: NoteView | undefined,
  select: Select,
) {
  const selected =
    current && current.parent === parent.id && current.thread === parent.thread
      ? imageFor(parent, current)
      : undefined;
  const render = (item: Attachment) => {
    const image = slot(parent, item),
      name = item.name;
    const view = { parent: parent.id, thread: parent.thread, image, name };
    const active =
      current?.parent === parent.id &&
      current.image === image &&
      current.name === name;
    const draft = active && current.draft;
    const entries = pinsFor(rows, view);
    const timed = entries.flatMap(({ row, point, done }) =>
      point.time !== undefined ? [{ row, time: point.time, done }] : [],
    );
    const time = active
      ? (current.draft?.time ??
        timed.find((entry) => entry.row.id === current.active)?.time)
      : undefined;
    const part = active
      ? (
          current.draft ??
          entries.find((e) => e.row.id === current.active)?.point
        )?.object
      : undefined;
    const choose = (id: string) => select({ ...view, active: id });
    return {
      active,
      placeObject: (object: ModelPart) =>
        select({ ...view, draft: { object, image, name } }),
      focus: active && part ? { object: part, view: current } : undefined,
      objects: entries.map(
        ({ point, row, done }) =>
          point.object && (
            <button
              type="button"
              className="timePin partChip"
              title={objectPath(point.object) + " / " + row.text}
              aria-current={active && current.active === row.id}
              key={row.id}
              onClick={() => choose(row.id)}
            >
              {done && <Check />}
              {pinLabel(point)}
            </button>
          ),
      ),
      seek: active && time !== undefined ? { time, view: current } : undefined,
      placeTime: (time: number) =>
        select({ ...view, draft: { time, image, name } }),
      timeline: timed.map(({ row, done }) => (
        <button
          type="button"
          className="timePin"
          key={row.id}
          aria-current={active && current.active === row.id}
          title={row.author + " / " + row.text}
          aria-label={"Go to " + pinLabel(row.pin!) + (done ? ", done" : "")}
          onClick={() => choose(row.id)}
        >
          {done && <Check />}
          {pinLabel(row.pin!)}
        </button>
      )),
      place: (x: number, y: number) =>
        select({ ...view, draft: { x, y, image, name } }),
      close: () => select(),
      markers: (
        <>
          {entries.map(
            ({ row, point, done }, i) =>
              point.time === undefined &&
              !point.object && (
                <button
                  type="button"
                  className="photoMarker"
                  key={row.id}
                  aria-current={active && current.active === row.id}
                  title={
                    "Note " +
                    (i + 1) +
                    " by " +
                    row.author +
                    (done ? " (done)" : "")
                  }
                  data-done={done}
                  onClick={() => select({ ...view, active: row.id })}
                  style={{
                    left: point.x * 100 + "%",
                    top: point.y * 100 + "%",
                  }}
                >
                  {i + 1}
                </button>
              ),
          )}
          {draft && draft.time === undefined && !draft.object && (
            <span
              className="photoMarker"
              style={{ left: draft.x * 100 + "%", top: draft.y * 100 + "%" }}
            >
              +
            </span>
          )}
        </>
      ),
    };
  };
  return Object.assign(render, { selected });
}
function Line({ row }: { row: Message }) {
  return (
    <div className="photoLine">
      <div className="row">
        <strong>{row.author}</strong>
        <small>
          {new Date(row.at).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </small>
      </div>
      <p>{row.text}</p>
    </div>
  );
}
export function PhotoNotes({
  ws,
  chat,
  parent,
  view,
  select,
  attach,
}: {
  ws: Workspace;
  chat: Chat;
  parent: Message;
  view: NoteView;
  select: Select;
  attach: (items: Attachment[]) => void;
}) {
  const image = imageFor(parent, view);
  const timed = image && ["Audio", "Video", "Model"].includes(kind(image));
  const [small, narrow] = useState(
    () => matchMedia("(max-width:760px)").matches,
  );
  useEffect(() => {
    const query = matchMedia("(max-width:760px)");
    const update = () => narrow(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const entries = pinsFor(ws.p.messages, view);
  const selected = entries.find((x) => x.row.id === view.active);
  const input = useRef<HTMLTextAreaElement>(null),
    focused = useRef<HTMLDivElement>(null);
  const key = draftKey(view),
    value = ws.p.replies[key]?.text ?? "";
  const edit = (text: string) => {
    if (text) ws.p.replies[key] = { text, attachments: [], photo: view };
    else delete ws.p.replies[key];
    ws.save();
  };
  useEffect(() => {
    focused.current?.scrollIntoView({ block: "nearest" });
    input.current?.focus();
  }, [view]);
  function submit() {
    if (!value.trim() || (!selected && !view.draft)) return;
    const posted = ws.postComment(
      chat,
      selected?.row.id ?? parent.id,
      value.trim(),
      [],
      { pin: view.draft },
    );
    if (!posted) return;
    edit("");
    if (view.draft) select({ ...view, active: posted.id, draft: undefined });
    else {
      input.current?.focus();
      requestAnimationFrame(() =>
        focused.current?.scrollIntoView({ block: "nearest" }),
      );
    }
  }
  const revision = useRef<NoteView | undefined>(view);
  revision.current = view;
  useEffect(() => {
    revision.current = view;
    return () => {
      if (revision.current === view) revision.current = undefined;
    };
  }, [view]);
  async function include(point: Pin, note: string, discussion?: Message[]) {
    if (!image) return;
    try {
      const snapshot = point.object
        ? await verifyModel(image, point.object)
        : undefined;
      if (revision.current !== view || imageFor(parent, view) !== image) return;
      const marked = {
        ...(snapshot && !image.file ? localFile(snapshot) : image),
        mark: noteMark(point, note),
        privateChat: chat.privateChat || image.privateChat,
      };
      if (discussion)
        attach(
          chipsForThread(
            chat,
            discussion.map((r, i) => ({
              ...r,
              attachments: i ? [] : [marked],
            })),
          ),
        );
      else {
        if (note !== (ws.p.replies[key]?.text ?? "").trim()) return;
        attach([marked]);
        edit("");
        select();
      }
    } catch (error) {
      ws.notify(String(error));
    }
  }
  return (
    <>
      <header className="row">
        <strong className="grow">Playtest notes</strong>
        <button title="Close notes" onClick={() => select()}>
          <X />
        </button>
      </header>
      <div className="photoSource row">
        <GitBranch />
        <span title={chat.branch}>{chat.branch}</span>
        <span title={view.name}>{view.name}</span>
      </div>
      {!image ? (
        <p>File unavailable. Notes are still readable.</p>
      ) : timed ? (
        small && (
          <div className="photoSmall">
            <Gallery
              items={[image]}
              notes={photoNotes(parent, ws.p.messages, view, select)}
            />
          </div>
        )
      ) : (
        <div className="photoSmall">
          <div className="pinImage">
            <PreviewImage item={image} />
            {photoNotes(parent, ws.p.messages, view, select)(image).markers}
          </div>
        </div>
      )}
      <div
        className="photoList grow"
        data-private-chat={chat.privateChat || undefined}
      >
        {entries.map(({ point, row, done, replies }, i) => {
          const current = selected?.row === row;
          const label = pinLabel(point);
          const choose = () =>
            select({ ...view, active: row.id, draft: undefined });
          return (
            <div
              className="photoEntry"
              data-active={current}
              ref={current ? focused : undefined}
              key={row.id}
            >
              <button
                className={point.time !== undefined ? "timePin" : "noteNumber"}
                aria-current={current}
                aria-label={
                  "Select note " +
                  (i + 1) +
                  " at " +
                  label +
                  (done ? ", done" : "")
                }
                title={label}
                onClick={choose}
              >
                {point.time !== undefined ? label : i + 1}
              </button>
              <div className="grow">
                {point.object && (
                  <button
                    className="objectLink"
                    title={"Focus " + objectPath(point.object)}
                    onClick={choose}
                  >
                    {point.object.label}
                    <small>{objectPath(point.object)}</small>
                  </button>
                )}
                <div onClick={choose}>
                  <Line row={row} />
                </div>
                {replies.map((reply) => (
                  <Line row={reply} key={reply.id} />
                ))}
                <div className="row noteTools">
                  <button
                    onClick={() =>
                      ws.postComment(
                        chat,
                        row.id,
                        done ? "Reopened" : "Marked done",
                        [],
                        { resolved: !done },
                      )
                    }
                  >
                    {done ? <Check /> : <Square />}
                    {done ? "Reopen" : "Mark done"}
                  </button>
                  {current && image ? (
                    <button
                      title="Attach this note, replies and media to the composer"
                      onClick={() =>
                        include(point, row.text, [row, ...replies])
                      }
                    >
                      <AttachIcon />
                      Attach to chat
                    </button>
                  ) : (
                    <button onClick={choose}>Reply</button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {(view.draft || selected) && (
        <div className="photoForm">
          <label htmlFor="noteEntry">
            {view.draft
              ? view.draft.object
                ? "New note on " + pinLabel(view.draft)
                : view.draft.time === undefined
                  ? "New note"
                  : "New note at " + pinLabel(view.draft)
              : "Reply to note " + (entries.indexOf(selected!) + 1)}
          </label>
          <textarea
            id="noteEntry"
            ref={input}
            placeholder={
              view.draft ? "What should change here?" : "Write a reply..."
            }
            value={value}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="row">
            <small className="grow">
              {chat.privateChat
                ? "Private"
                : ws.client
                  ? "Shared with team"
                  : "Local"}{" "}
              / No agent
            </small>
            <button
              className="primary"
              disabled={!value.trim()}
              onClick={submit}
            >
              {view.draft ? "Add note" : "Reply"}
            </button>
          </div>
          {image && view.draft && (
            <button
              title="Attach to the composer without posting a note"
              onClick={() => view.draft && include(view.draft, value.trim())}
            >
              <AttachIcon />
              Add to draft only
            </button>
          )}
        </div>
      )}
    </>
  );
}
