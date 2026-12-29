import { useEffect, useRef } from "react";
import { Check, GitBranch, Square, X } from "lucide-react";
import { AttachIcon } from "./chat-actions";
import { chipsForThread } from "./context";
import { PreviewImage, type Attachment } from "./media";
import {
  pinsFor,
  slot,
  draftKey,
  imageFor,
  type NoteView,
  type Pin,
} from "./pins";
import type { Chat, Message } from "./state";
import type { Workspace } from "./session";

type Select = (view?: NoteView) => void;
const coordinates = ({ x, y }: Pin) =>
  Math.round(x * 100) + "%, " + Math.round(y * 100) + "%";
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
          {view.active ? "Resume reply" : "Resume note"} / {view.name}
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
  return (item: Attachment) => {
    const image = slot(parent, item),
      name = item.name;
    const view = { parent: parent.id, thread: parent.thread, image, name };
    const active =
      current?.parent === parent.id &&
      current.image === image &&
      current.name === name;
    const draft = active && current.draft;
    return {
      active,
      place: (x: number, y: number) =>
        select({ ...view, draft: { x, y, image, name } }),
      close: () => select(),
      markers: (
        <>
          {pinsFor(rows, view).map(({ row, point, done }, i) => (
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
              style={{ left: point.x * 100 + "%", top: point.y * 100 + "%" }}
            >
              {i + 1}
            </button>
          ))}
          {draft && (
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
        <p>Image unavailable. Notes are still readable.</p>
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
          const label = coordinates(point);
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
                className="noteNumber"
                aria-label={"Select note " + (i + 1)}
                title={label}
                onClick={choose}
              >
                {i + 1}
              </button>
              <div className="grow">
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
                      title="Attach this note, replies and image to the composer"
                      onClick={() => {
                        const marked = {
                          ...image,
                          mark: {
                            x: point.x,
                            y: point.y,
                            label,
                            note: row.text,
                          },
                        };
                        attach(
                          chipsForThread(chat, [
                            { ...row, attachments: [marked] },
                            ...replies.map((reply) => ({
                              ...reply,
                              attachments: [],
                            })),
                          ]),
                        );
                      }}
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
              ? "New note"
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
              title="Attach this spot to the composer without posting a note"
              onClick={() => {
                if (!view.draft) return;
                attach([
                  {
                    ...image,
                    privateChat: chat.privateChat || image.privateChat,
                    mark: {
                      x: view.draft.x,
                      y: view.draft.y,
                      label: coordinates(view.draft),
                      note: value.trim(),
                    },
                  },
                ]);
                edit("");
                select();
              }}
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
