import { confirmAction as confirmRun } from "./confirm";
import { Activity } from "./Activity";
import { ResponseText } from "./response";
import { Suggestions } from "./suggestions";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Square,
  Network,
  MessageSquare,
  RotateCcw,
  FilePlus,
  Eye,
  X,
  Paperclip,
  ImagePlus,
  ChevronsDown,
} from "lucide-react";
import { chipsForThread } from "./context";
import { type Attachment, Gallery, dropped } from "./media";
import { FileMenu, Prompt, localFile } from "./files";
import { AgentControl, Voice } from "./controls";
import { Chips } from "./ui";
import { type Chat, type Message, providers } from "./state";
import type { Workspace } from "./session";
export function Composer({
  chat,
  refresh,
  send,
  preview,
  busy,
  stop,
  placeholder,
  next,
  branch,
  start = false,
}: {
  chat: Chat;
  refresh: () => void;
  send: () => void;
  preview: (a: Attachment) => void;
  busy?: boolean;
  stop?: () => void;
  placeholder?: string;
  next?: string;
  branch: string;
  start?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const suggestion =
    !busy && !start && !chat.draft && !chat.attachments.length
      ? next
      : undefined;
  const accept = () => {
    if (!suggestion) return;
    chat.draft = suggestion;
    refresh();
    ref.current?.focus();
  };
  const add = (...items: Attachment[]) => {
    chat.attachments.push(...items);
    refresh();
    ref.current?.focus();
  };
  const files = (f: FileList) => add(...Array.from(f, localFile));
  return (
    <div
      className="composer"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => dropped(e, (a) => add(a), files)}
    >
      <Chips
        items={chat.attachments}
        remove={(i) => {
          chat.attachments.splice(i, 1);
          refresh();
        }}
        show={preview}
      />
      <Prompt
        branch={branch}
        ref={ref}
        aria-label={start ? "Workspace prompt" : "Message"}
        value={chat.draft}
        placeholder={
          suggestion ||
          placeholder ||
          "Message " + providers[chat.agent] + " or reference files with @"
        }
        selectFiles={(items, text) => {
          chat.draft = text;
          add(...items);
        }}
        onChange={(e) => {
          chat.draft = e.target.value;
          refresh();
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault();
            files(e.clipboardData.files);
          }
        }}
        onKeyDown={(e) => {
          if (
            suggestion &&
            e.key === "Tab" &&
            !e.shiftKey &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            accept();
            return;
          }
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (!busy) send();
          }
        }}
      />
      {suggestion && (
        <button type="button" className="acceptNext" onClick={accept}>
          <kbd>Tab</kbd> Use suggestion
        </button>
      )}
      <div className="row">
        <FileMenu branch={branch} add={(a) => add(...a)} />
        <AgentControl c={chat} refresh={refresh} />
        <Voice c={chat} refresh={refresh} focus={() => ref.current?.focus()} />
        <button
          title="Allow subagents"
          data-hint="Allow Codex and Claude to share selected context and work in this workspace. Up to three cross-provider requests per turn."
          aria-description="Allow Codex and Claude to share selected context and work in this workspace. Up to three cross-provider requests per turn."
          aria-pressed={chat.delegate}
          onClick={() => {
            chat.delegate = !chat.delegate;
            refresh();
          }}
        >
          <Network />
          {chat.delegate && "Subagents"}
        </button>
        <button
          title="Read-only review"
          data-hint="Review files and suggest changes without editing the workspace."
          aria-description="Review files and suggest changes without editing the workspace."
          aria-pressed={chat.readonly}
          onClick={() => {
            chat.readonly = !chat.readonly;
            refresh();
          }}
        >
          <Eye />
          {chat.readonly && "Read only"}
        </button>
        {chat.agent === 0 && (
          <button
            disabled={chat.readonly}
            title="Generate image with Codex"
            data-hint="Use the signed-in Codex account to generate an image."
            aria-description="Use the signed-in Codex account to generate an image."
            onClick={() => {
              chat.draft =
                "Generate an image using image generation and save it in this workspace. " +
                chat.draft;
              refresh();
              ref.current?.focus();
            }}
          >
            <ImagePlus />
          </button>
        )}
        <div className="grow" />
        <button
          title={busy ? "Stop" : "Send"}
          className="primary send"
          onClick={busy ? stop : send}
          disabled={!busy && !chat.draft.trim() && !chat.attachments.length}
        >
          {busy ? <Square /> : <ArrowUp />}
        </button>
      </div>
    </div>
  );
}
type FeedProps = {
  suggestWorkspace?: (prompt: string) => void;
  actions: (name: string, cmd: string) => void;
  ws: Workspace;
  chat: Chat;
  root: string;
  attach: (a: Attachment) => void;
  preview: (a: Attachment) => void;
  discuss: (m: Message) => void;
  undo: (id: string) => void;
  review: () => void;
  repeat: () => void;
};
export function Feed({
  suggestWorkspace,
  actions,
  ws,
  chat,
  root,
  attach,
  preview,
  discuss,
  undo,
  review,
  repeat,
}: FeedProps) {
  const feed = useRef<HTMLDivElement>(null),
    pinned = useRef(true);
  const [bottom, B] = useState(true);
  const all = ws.p.messages.filter((x) => x.thread === chat.id);
  const rows = all.filter((x) => !x.parent);
  const end = rows.at(-1);
  const addPrompt = useCallback(
    (text: string) => {
      chat.draft = [chat.draft, text].filter(Boolean).join("\n");
      ws.save();
    },
    [chat, ws],
  );
  const attachRef = useRef(attach);
  attachRef.current = attach;
  const addMedia = useCallback(
    (item: Attachment) => attachRef.current(item),
    [],
  );
  useEffect(() => {
    const el = feed.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [
    chat.id,
    end?.id,
    end?.text,
    end?.events.length,
    end?.attachments.length,
  ]);
  return (
    <div
      className="feed grow"
      ref={feed}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        B(pinned.current);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) =>
        dropped(e, attach, (files) =>
          Array.from(files, localFile).forEach(attach),
        )
      }
    >
      <div className="measure">
        {!rows.length && (
          <div className="empty">
            <img src="/shed.svg" width="48" alt="" />
            <h1>What would you like to work on?</h1>
            <p>
              {chat.branch} / {providers[chat.agent]}
            </p>
            <small>
              Use @ for files and folders. Comments stay with your team.
            </small>
          </div>
        )}
        {rows.map((m) => {
          const replies = all.filter((x) => x.parent === m.id);
          return (
            <article key={m.id} id={"msg-" + m.id}>
              <div className="row">
                <strong>{m.author}</strong>
                <small>
                  {new Date(m.at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </small>
                <button title="Reply to message" onClick={() => discuss(m)}>
                  <MessageSquare />
                  {replies.length || "Reply"}
                </button>
              </div>
              <Activity message={m} />
              <div className="prose">
                {m.role === "assistant" && m.state === "done" ? (
                  <ResponseText
                    text={m.text}
                    root={root}
                    preview={preview}
                    attachments={m.attachments}
                    apply={addPrompt}
                    attach={addMedia}
                  />
                ) : (
                  m.text
                )}
              </div>
              {m.role === "assistant" && m.state === "done" && (
                <Suggestions
                  runDevice={
                    ws.client
                      ? async (name, action) => {
                          try {
                            const client = ws.client;
                            const matches = (await ws.devices()).filter(
                              (d) =>
                                d.name === name && d.actions.includes(action),
                            );
                            if (matches.length !== 1)
                              throw Error(
                                "Select an available device and action in Runners.",
                              );
                            const device = matches[0];
                            if (
                              await confirmRun(
                                "Run " +
                                  action +
                                  " on " +
                                  name +
                                  " (" +
                                  device.platform +
                                  ", " +
                                  device.id +
                                  ") with your current workspace files?",
                              )
                            ) {
                              if (ws.client !== client)
                                throw Error(
                                  "Server changed. Review the action again.",
                                );
                              await ws.send(root, chat, false, action, device);
                            }
                          } catch (e) {
                            ws.notify(String(e));
                          }
                        }
                      : undefined
                  }
                  suggestWorkspace={suggestWorkspace}
                  text={m.text}
                  chat={chat}
                  save={ws.save}
                  review={actions}
                />
              )}
              {m.state && m.state !== "done" && m.state !== "working" && (
                <small>{m.state}</small>
              )}
              {m.attachments.length > 0 &&
                (m.role === "assistant" ? (
                  <Gallery
                    items={m.attachments}
                    attach={attach}
                    open={preview}
                  />
                ) : (
                  <Chips items={m.attachments} show={preview} />
                ))}
              {m.checkpoint && (
                <div className="row">
                  <button onClick={review}>Review changes</button>
                  <button
                    disabled={ws.jobs.has(root)}
                    onClick={() => undo(m.checkpoint!)}
                  >
                    <RotateCcw />
                    Restore checkpoint
                  </button>
                </div>
              )}
              {ws.canRecover(m) && (
                <div className="row">
                  <button
                    className="outline"
                    onClick={() =>
                      ws.recoverJob(m).catch((e) => ws.notify(String(e)))
                    }
                  >
                    Retrieve runner result
                  </button>
                  <button
                    onClick={async () => {
                      if (
                        await confirmRun(
                          "Cancel this job if it is still running on the device?",
                        )
                      )
                        await ws
                          .recoverJob(m, true)
                          .catch((e) => ws.notify(String(e)));
                    }}
                  >
                    Cancel runner job
                  </button>
                </div>
              )}
              {m === end &&
                ["failed", "interrupted"].includes(m.state || "") && (
                  <button className="outline" onClick={repeat}>
                    Continue with {providers[chat.agent]}
                  </button>
                )}
            </article>
          );
        })}
        {!bottom && (
          <button
            className="scrollEnd"
            onClick={() => {
              if (feed.current)
                feed.current.scrollTop = feed.current.scrollHeight;
            }}
          >
            <ChevronsDown />
            Latest
          </button>
        )}
      </div>
    </div>
  );
}
export function Discussion({
  ws,
  chat,
  parent,
  close,
  attach,
}: {
  ws: Workspace;
  chat: Chat;
  parent: Message;
  close: () => void;
  attach: (a: Attachment) => void;
}) {
  const draft = ws.p.replies[parent.id];
  const [files, F] = useState<Attachment[]>(draft?.attachments ?? []),
    [text, T] = useState(draft?.text ?? ""),
    [sharing, S] = useState(false),
    [skip, exclude] = useState<string[]>([]);
  useEffect(() => {
    const old = ws.p.replies[parent.id];
    if (text || files.length) {
      if (old?.text === text && old.attachments === files) return;
      ws.p.replies[parent.id] = { text, attachments: files };
    } else if (old) delete ws.p.replies[parent.id];
    else return;
    ws.save();
  }, [ws, parent.id, text, files]);
  const rows = [parent, ...ws.p.messages.filter((x) => x.parent === parent.id)];
  return (
    <>
      <header className="row">
        <strong className="grow">Thread</strong>
        <button title="Close thread" onClick={close}>
          <X />
        </button>
      </header>
      <div className="threadFeed grow">
        {rows.map((row) => (
          <div key={row.id} className="threadMsg">
            {sharing && (
              <input
                type="checkbox"
                checked={!skip.includes(row.id)}
                onChange={(e) =>
                  exclude(
                    e.target.checked
                      ? skip.filter((id) => id !== row.id)
                      : [...skip, row.id],
                  )
                }
              />
            )}
            <strong>{row.author}</strong>
            <p>{row.text}</p>
            <Chips items={row.attachments} show={attach} />
          </div>
        ))}
      </div>
      {sharing ? (
        <div className="row">
          <button onClick={() => S(false)}>Cancel</button>
          <button
            className="primary"
            disabled={skip.length === rows.length}
            onClick={() => {
              chipsForThread(
                chat,
                rows.filter((r) => !skip.includes(r.id)),
              ).forEach(attach);
              S(false);
            }}
          >
            <Paperclip />
            Attach selected
          </button>
        </div>
      ) : (
        <>
          <Chips
            items={files}
            show={attach}
            remove={(i) => F(files.filter((_, idx) => idx !== i))}
          />
          {text.endsWith("@") && (
            <div className="row">
              {ws.peers.map((peer) => (
                <button
                  key={peer.keyId + peer.deviceId}
                  onClick={() => T(text + peer.nickname + " ")}
                >
                  @{peer.nickname}
                </button>
              ))}
            </div>
          )}
          <textarea
            placeholder="Reply to teammates only"
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                F([...files, ...Array.from(e.clipboardData.files, localFile)]);
              }
            }}
            value={text}
            onChange={(e) => T(e.target.value)}
          />
          <div className="row">
            <FileMenu branch={chat.branch} add={(a) => F([...files, ...a])} />
            <button onClick={() => S(true)}>
              <FilePlus />
              Attach to chat
            </button>
            <div className="grow" />
            <button
              disabled={!text.trim() && !files.length}
              onClick={() => {
                ws.comment(chat, parent.id, text, files);
                T("");
                F([]);
              }}
              className="primary"
            >
              Reply
            </button>
          </div>
        </>
      )}
    </>
  );
}
