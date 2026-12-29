import { useEffect, useRef, useState } from "react";
import { Check, GitBranch, Square, X } from "lucide-react";
import { AttachIcon } from "./chat-actions";
import { chipsForThread } from "./context";
import { PreviewImage, type Attachment } from "./media";
import { pinsFor, slot, type NoteView } from "./pins";
import type { Chat, Message } from "./state";
import type { Workspace } from "./session";

type Select = (view?: NoteView) => void;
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
  const image = parent.attachments.find(
    (a) => slot(parent, a) === view.image && a.name === view.name,
  );
  const entries = pinsFor(ws.p.messages, view);
  const selected = entries.find((x) => x.row.id === view.active);
  const input = useRef<HTMLTextAreaElement>(null),
    focused = useRef<HTMLDivElement>(null);
  const [drafts, set] = useState<Record<string, string>>({});
  const key = view.active || "draft",
    value = drafts[key] ?? "";
  const edit = (text: string) => set({ ...drafts, [key]: text });
  useEffect(() => {
    focused.current?.scrollIntoView({ block: "nearest" });
    input.current?.focus();
  }, [view.active, view.draft, selected?.replies.length]);
  function submit() {
    if (!value.trim() || !image || (!selected && !view.draft)) return;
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
        <p>This image is no longer available.</p>
      ) : (
        <>
          <div className="photoSmall">
            <div className="pinImage">
              <PreviewImage item={image} />
              {photoNotes(parent, ws.p.messages, view, select)(image).markers}
            </div>
          </div>
          <div
            className="photoList grow"
            data-private-chat={chat.privateChat || undefined}
          >
            {entries.map(({ point, row, done, replies }, i) => {
              const current = selected?.row === row;
              const label =
                Math.round(point.x * 100) +
                "%, " +
                Math.round(point.y * 100) +
                "%";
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
                      {current ? (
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
            </div>
          )}
        </>
      )}
    </>
  );
}
