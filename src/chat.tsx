import { requestedLimit } from "./investigation";
import { InvestigationContext } from "./InvestigationContext";
import { requestsFor, question, testFor, shareResult } from "./feedback";
import { confirmAction as confirmRun } from "./confirm";
import { Activity, activityLabel } from "./Activity";
import { reviewAction } from "./RunnerReview";
import { RunnerProgress, actionStatus } from "./RunnerProgress";
import { ResponseText, responseText } from "./response";
import { AttachIcon, CopyAction } from "./chat-actions";
import { Suggestions } from "./suggestions";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { RightClick } from "./Navigation";
import {
  ArrowUp,
  Square,
  Network,
  MessageSquare,
  RotateCcw,
  ListPlus,
  CornerUpRight,
  Pencil,
  Play,
  CircleAlert,
  LoaderCircle,
  Eye,
  X,
  ImagePlus,
  LockKeyhole,
  Users,
  ChevronsDown,
} from "lucide-react";
import { chipsForThread } from "./context";
import { type Attachment, Gallery, reviewable } from "./media";
import { photoNotes, NoteLinks } from "./PhotoNotes";
import type { NoteView } from "./pins";
import { FileMenu, Prompt, localFile, addFiles, fileDrop } from "./files";
import { AgentControl, Voice } from "./controls";
import { Chips } from "./ui";
import { PromptLibrary } from "./PromptLibrary";
import { type Chat, type Message, type QueuedPrompt, providers } from "./state";
import type { Workspace } from "./session";
function RunStatus({ message }: { message: Message }) {
  const [now, setNow] = useState(Date.now);
  const live = message.state === "working";
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  const elapsed = Math.max(0, Math.floor((now - message.at) / 1000));
  const event = message.events.findLast((e) => !e.usage && e.type !== "update");
  const failed =
    !live ||
    event?.type === "error" ||
    !!event?.exitCode ||
    event?.status === "failed";
  const label = message.remoteAction
    ? actionStatus(message, now)
    : !live
      ? message.text.trim().split("\n").at(-1) || "Request failed"
      : event
        ? activityLabel(event).label
        : message.text
          ? "Responding"
          : "Starting";
  return (
    <button
      type="button"
      className={"runLine" + (failed ? " hasError" : "")}
      aria-label={live ? "Current agent activity" : "Show failed response"}
      title={label}
      onClick={() =>
        document
          .getElementById("msg-" + message.id)
          ?.scrollIntoView({ block: "nearest" })
      }
    >
      {failed ? <CircleAlert /> : <LoaderCircle className="toolSpin" />}
      <strong>{message.author}</strong>
      <time>
        {live
          ? Math.floor(elapsed / 60) +
            ":" +
            String(elapsed % 60).padStart(2, "0")
          : "Failed"}
      </time>
      <span>{label}</span>
    </button>
  );
}
function ConversationScope({
  ws,
  chat,
  typing,
  start,
  newConversation,
}: {
  ws: Workspace;
  chat: Chat;
  typing: boolean;
  start: boolean;
  newConversation?: () => void;
}) {
  const linked = !!ws.p.config?.projectId;
  const team = linked && !chat.privateChat;
  const wasShared = !linked && !chat.privateChat && ws.p.previousLink;
  const status = chat.privateChat
    ? "File edits still affect the project."
    : wasShared
      ? "Earlier messages may still be visible to teammates."
      : !team
        ? "No team sync"
        : !ws.client || ws.status !== "Connected"
          ? "Offline. Check sync before sending."
          : typing
            ? "Draft visible while typing"
            : !start && ws.client.config.shareTyping === true
              ? "Draft preview paused"
              : "Messages and files shared on send";
  return (
    <div className="chatVisibility">
      {team || wasShared ? <Users /> : <LockKeyhole />}
      <strong>
        {team ? "Visible to team" : wasShared ? "Sync off" : "Only you"}
      </strong>
      <span title={status} data-live={typing || undefined}>
        {status}
      </span>
      {newConversation && (linked || chat.privateChat) && (
        <button type="button" onClick={newConversation}>
          {chat.privateChat
            ? linked
              ? "New team chat"
              : "New local chat"
            : "New private chat"}
        </button>
      )}
    </div>
  );
}
export function Composer({
  onTyping,
  openPool,
  newConversation,
  onSettled,
  ws,
  root,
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
  onTyping?: (field: HTMLTextAreaElement) => void;
  openPool?: () => void;
  onSettled?: () => void;
  newConversation?: () => void;
  ws?: Workspace;
  root?: string;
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
  const [library, setLibrary] = useState(false);
  const job = ws && root ? ws.jobs.get(root) : undefined;
  const current = job?.message.thread === chat.id ? job.message : undefined;
  const last =
    !current &&
    !start &&
    ws?.p.messages.findLast(
      (row) => row.thread === chat.id && row.role === "assistant",
    );
  const canQueue =
    !!busy && !!job && !job.stop && job.message.thread === chat.id;
  const hasDraft = !!chat.draft.trim() || !!chat.attachments.length;
  const schedule = async (steer = false, item?: QueuedPrompt) => {
    if (!ws || !root) return;
    if (
      steer &&
      job?.remote &&
      !(await confirmRun(
        "Stop the runner and start this message? Partial remote changes stay on the runner.",
      ))
    )
      return;
    try {
      if (steer && job !== ws.jobs.get(root)) {
        ws.notify(
          "The running request changed. Check the queue before steering again.",
        );
        return;
      }
      const request = item ?? ws.enqueue(root, chat);
      if (steer || item) {
        try {
          await ws.runQueued(root, chat, request, steer);
        } finally {
          onSettled?.();
        }
      }
    } catch (error) {
      ws.notify(String(error));
    }
  };
  const take = (item: QueuedPrompt, edit = false) => {
    chat.queue = chat.queue?.filter((entry) => entry !== item);
    if (edit) {
      chat.draft = item.draft;
      chat.attachments = item.attachments;
      chat.agent = item.agent;
      chat.choices = item.choices;
      chat.delegate = item.delegate;
      chat.readonly = item.readonly;
      if (chat.investigation) {
        chat.investigation.concepts = !!item.concepts;
        chat.investigation.limit = item.conceptLimit;
      }
      ref.current?.focus();
    }
    if (!chat.queue?.length) chat.queuePaused = false;
    refresh();
  };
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
    if (!chat.privateChat && items.some((a) => a.privateChat))
      return ws?.notify("Private attachments stay in private chats.");
    const added = addFiles(chat.attachments, ...items);
    if (items.length && !added) ws?.notify("Already attached");
    refresh();
    ref.current?.focus();
  };
  const files = (f: FileList) => add(...Array.from(f, localFile));
  return (
    <div
      className="composer"
      data-private-chat={chat.privateChat || undefined}
      {...fileDrop((items) => add(...items))}
    >
      {ws && (
        <ConversationScope
          ws={ws}
          chat={chat}
          typing={!!onTyping}
          start={start}
          newConversation={newConversation}
        />
      )}
      {chat.investigation && (
        <div className="researchMode row">
          <Eye />
          <strong>Investigation</strong>
          <div className="grow" />
          {(chat.investigation.concepts ||
            (chat.agent === 0 &&
              !chat.privateChat &&
              !(root && ws?.targets.has(root)))) && (
            <label title="Allow Codex to generate concept images for this turn. May use image credits.">
              <input
                type="checkbox"
                checked={chat.investigation.concepts}
                onChange={(e) => {
                  chat.investigation!.concepts = e.target.checked;
                  refresh();
                }}
              />
              Concept images
            </label>
          )}
          <button type="button" onClick={openPool}>
            Suggestion pool
          </button>
          {ws && (
            <InvestigationContext
              key={chat.id}
              chat={chat}
              project={ws.p}
              refresh={refresh}
              add={add}
              local={!(root && ws.targets.has(root))}
            />
          )}
        </div>
      )}
      {current ? (
        <RunStatus key={current.id} message={current} />
      ) : last && last.state === "failed" ? (
        <RunStatus key={last.id} message={last} />
      ) : null}
      {!!chat.queue?.length && ws && root && !start && (
        <section aria-label="Queued messages" className="messageQueue">
          <small>
            {chat.queue.length} queued
            {chat.queuePaused || !busy ? " / Paused" : " / After this response"}
          </small>
          {chat.queue.map((item, i) => (
            <div key={item.id} className="queuedMessage">
              <div className="row">
                <small>{providers[item.agent]}</small>
                <span className="grow" title={item.draft}>
                  {item.draft || "Review attachments"}
                </span>
                {!busy && i === 0 && (
                  <button
                    title="Resume queue"
                    onClick={() => schedule(false, item)}
                  >
                    <Play />
                    Resume
                  </button>
                )}
                {canQueue && (
                  <button
                    title="Stop and send this next"
                    onClick={() => schedule(true, item)}
                  >
                    <CornerUpRight />
                    Steer
                  </button>
                )}
                <button
                  disabled={hasDraft}
                  title={
                    hasDraft
                      ? "Clear your draft to edit this message"
                      : "Edit queued message"
                  }
                  onClick={() => take(item, true)}
                >
                  <Pencil />
                </button>
                <button
                  title="Remove queued message"
                  onClick={() => take(item)}
                >
                  <X />
                </button>
              </div>
              {item.concepts && (
                <small>
                  Requested {requestedLimit(item.conceptLimit)}{" "}
                  {requestedLimit(item.conceptLimit) === 1 ? "image" : "images"}
                  . May use credits. No spending cap.
                </small>
              )}
              <Chips items={item.attachments} show={preview} />
            </div>
          ))}
        </section>
      )}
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
          (chat.investigation &&
            "Ask a question or describe what to explore...") ||
          placeholder ||
          "Message " + providers[chat.agent] + " or reference files with @"
        }
        selectFiles={(items, text) => {
          chat.draft = text;
          add(...items);
        }}
        onChange={(e) => {
          chat.draft = e.target.value;
          onTyping?.(e.currentTarget);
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
            else if (canQueue && hasDraft) void schedule();
          }
        }}
      />
      {library && (
        <PromptLibrary
          draft={chat.draft}
          attach={add}
          close={() => setLibrary(false)}
        />
      )}
      <div className="row">
        <FileMenu
          branch={branch}
          add={(a) => add(...a)}
          library={() => setLibrary(true)}
        />
        <AgentControl c={chat} refresh={refresh} />
        <Voice c={chat} refresh={refresh} focus={() => ref.current?.focus()} />
        {!chat.investigation && (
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
        )}
        {!chat.investigation && (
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
        )}
        {chat.agent === 0 && !chat.investigation && (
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
        {canQueue && hasDraft && (
          <>
            <button
              title="Stop this response and send now with chat context"
              onClick={() => schedule(true)}
            >
              <CornerUpRight />
              Steer
            </button>
            <button
              className="outline"
              title="Queue after this response"
              onClick={() => schedule()}
            >
              <ListPlus />
              Queue
            </button>
          </>
        )}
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
  openRunnerHelp?: (page: "Runners" | "Changes" | "Files") => void;
  currentVersion?: React.ReactNode;
  runningVersion?: boolean;
  notes?: NoteView;
  selectNotes?: (view?: NoteView) => void;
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
  openRunnerHelp,
  currentVersion,
  runningVersion,
  notes: activeNotes,
  selectNotes,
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
  const menu = useContext(RightClick);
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
    end?.state,
    end?.text,
    end?.events.length,
    end?.attachments.length,
  ]);
  return (
    <div
      className="feed grow"
      data-private-chat={chat.privateChat || undefined}
      ref={feed}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        B(pinned.current);
      }}
    >
      <div className="measure">
        {!rows.length && (
          <div className="empty">
            <img src="/shed.svg" width="48" alt="" />
            <h1>
              {chat.investigation
                ? "What should we investigate?"
                : "What would you like to work on?"}
            </h1>
            <p>
              {chat.branch} / {providers[chat.agent]}
            </p>
            <small>
              {chat.privateChat
                ? "Messages and notes stay out of team sync. Agents still use your local sign-in and can change shared files."
                : chat.investigation
                  ? "Ask for ideas or attach references. Suggestions stay off the board until you choose them."
                  : "Use @ for files and folders. Comments stay with your team."}
            </small>
          </div>
        )}
        {rows.map((m) => {
          const replies = all.filter((x) => x.parent === m.id && !x.pin);
          const gallery =
            m.role === "assistant"
              ? m.attachments
              : m.attachments.filter(reviewable);
          const other =
            m.role === "assistant"
              ? []
              : m.attachments.filter((a) => !reviewable(a));
          const text = m.role === "assistant" ? responseText(m.text) : m.text;
          const addMessage = () =>
            chipsForThread(chat, [{ ...m, text }]).forEach(attach);
          const notes = m.events.filter((e) => e.type === "update");
          const approvalFailed =
            m.role === "assistant" &&
            m.author === "Codex" &&
            m.events.some((e) => {
              if (e.type === "error")
                return /approval request failed/i.test(e.text);
              return (
                e.type === "tool" &&
                e.status === "failed" &&
                e.exitCode == null &&
                /approval request failed/i.test(e.detail || m.text)
              );
            });
          return (
            <article
              key={m.id}
              id={"msg-" + m.id}
              data-status={m.state}
              onContextMenu={(e) => {
                if (
                  !window.getSelection()?.isCollapsed ||
                  (e.target as HTMLElement).closest(
                    "pre,.cm-editor,img,video,audio,button",
                  )
                )
                  return;
                menu(e, [
                  { name: "Reply to message", run: () => discuss(m) },
                  {
                    name: "Copy message",
                    run: () => navigator.clipboard.writeText(text),
                  },
                  { name: "Attach message to composer", run: addMessage },
                  ...(m.checkpoint
                    ? [{ name: "Review changes", run: review }]
                    : []),
                ]);
              }}
            >
              <div className="row messageHeading">
                <strong>{m.author}</strong>
                <small>
                  {new Date(m.at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </small>
                <div className="grow" />
                <div className="row messageTools">
                  <CopyAction text={text} label="Copy message" />
                  <button
                    title="Attach message to composer"
                    onClick={addMessage}
                  >
                    <AttachIcon />
                  </button>
                  <button
                    className={replies.length ? "hasReplies" : undefined}
                    title="Reply to message"
                    onClick={() => discuss(m)}
                  >
                    <MessageSquare />
                    {replies.length || "Reply"}
                  </button>
                </div>
              </div>
              {m.remoteAction && (
                <RunnerProgress
                  message={m}
                  ws={ws}
                  root={root}
                  open={openRunnerHelp}
                />
              )}
              <Activity message={m} />
              {approvalFailed && (
                <div className="turnFailure" role="alert">
                  <CircleAlert />
                  <span>
                    Codex blocked a command. Chat retries cannot grant approval.
                    If basic reads fail on Windows, update the Codex CLI and
                    complete sandbox setup in the interactive CLI on the machine
                    running the agent. Review the command before retrying.
                  </span>
                </div>
              )}
              {!!notes.length && (
                <details className="progressNotes">
                  <summary>
                    {notes.length} progress{" "}
                    {notes.length === 1 ? "update" : "updates"}
                  </summary>
                  {notes.map((e, i) => (
                    <p key={i}>{e.text}</p>
                  ))}
                </details>
              )}
              {m.state === "done" && !!notes.length && (
                <small className="finalAnswer">Final answer</small>
              )}
              {m.state === "failed" && !m.remoteAction && (
                <div className="turnFailure" role="alert">
                  <CircleAlert />
                  Request failed
                </div>
              )}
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
              {m.role === "assistant" &&
                m.state === "done" &&
                !chat.investigation && (
                  <Suggestions
                    runDevice={
                      ws.client && !chat.privateChat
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
                              const approved = await reviewAction(
                                root,
                                device,
                                action,
                              );
                              if (approved) {
                                if (ws.client !== client)
                                  throw Error(
                                    "Server changed. Review the action again.",
                                  );
                                await ws.send(
                                  root,
                                  chat,
                                  false,
                                  action,
                                  approved,
                                );
                              }
                            } catch (e) {
                              ws.notify(String(e));
                            }
                          }
                        : undefined
                    }
                    suggestWorkspace={
                      chat.privateChat ? undefined : suggestWorkspace
                    }
                    text={m.text}
                    chat={chat}
                    save={ws.save}
                    review={actions}
                  />
                )}
              {m.state === "interrupted" && !m.remoteAction && (
                <small>{m.state}</small>
              )}
              {gallery.length > 0 && (
                <Gallery
                  items={gallery}
                  notes={
                    selectNotes
                      ? photoNotes(m, all, activeNotes, selectNotes)
                      : undefined
                  }
                  attach={attach}
                  open={preview}
                />
              )}
              {other.length > 0 && <Chips items={other} show={preview} />}
              {selectNotes && (
                <NoteLinks parent={m} rows={all} ws={ws} select={selectNotes} />
              )}
              {m === end &&
                (runningVersion ||
                  (m.role === "assistant" && m.state === "done")) &&
                currentVersion}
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
                !m.remoteAction &&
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
function TestResult({ ws, request }: { ws: Workspace; request: Message }) {
  const launch = testFor(ws, request);
  return (
    <section className="testResult" aria-label="Test result">
      {!launch ? (
        <small>
          No local test for this request yet. Choose Test pushed version in Team
          work, or reply without testing.
        </small>
      ) : launch.reply ? (
        <small>
          {launch.reply.sharedProject
            ? "Result shared for " + launch.sha.slice(0, 8) + "."
            : "Waiting to sync your result. See Sync status for details."}
        </small>
      ) : (
        <>
          <small title={launch.sha}>
            Test command started for <code>{launch.sha.slice(0, 8)}</code>. Only
            report what you checked.
          </small>
          {!!launch.exit && (
            <small role="status">
              Command exited with code {launch.exit}. Reply without a result if
              you could not test it.
            </small>
          )}
          {ws.readyToCopy ? (
            <div className="row wrap">
              {(["Pass", "Needs work"] as const).map((value) => (
                <button
                  key={value}
                  className="outline"
                  onClick={() =>
                    void shareResult(ws, request, value, confirmRun)
                  }
                >
                  {value}
                </button>
              ))}
            </div>
          ) : (
            <small>Reconnect to share a result.</small>
          )}
        </>
      )}
    </section>
  );
}
export function Discussion({
  focusReply,
  ws,
  chat,
  parent,
  close,
  preview,
  attachBatch,
}: {
  ws: Workspace;
  chat: Chat;
  parent: Message;
  close: () => void;
  preview: (a: Attachment) => void;
  attachBatch: (items: Attachment[]) => void;
  focusReply?: boolean;
}) {
  const canRequest =
    !!ws.client &&
    !chat.privateChat &&
    parent.role !== "comment" &&
    parent.branch === chat.branch &&
    !!parent.sharedProject &&
    parent.sharedProject === ws.client.config.projectId;
  const draft = ws.p.replies[parent.id];
  const [request, ask] = useState(!!draft?.feedback);
  const [files, F] = useState<Attachment[]>(draft?.attachments ?? []),
    [text, T] = useState(draft?.text ?? ""),
    [sharing, S] = useState(false),
    [skip, exclude] = useState<string[]>([]);
  useEffect(() => {
    const old = ws.p.replies[parent.id];
    if (text || files.length) {
      if (
        old?.text === text &&
        old.attachments === files &&
        !!old.feedback === request
      )
        return;
      ws.p.replies[parent.id] = { text, attachments: files, feedback: request };
    } else if (old) delete ws.p.replies[parent.id];
    else return;
    ws.save();
  }, [ws, parent.id, text, files, request]);
  const rows = [
    parent,
    ...ws.p.messages.filter(
      (x) => x.thread === chat.id && x.parent === parent.id && !x.pin,
    ),
  ];
  const active = requestsFor(rows);
  const addReplyFiles = (items: Attachment[]) => {
    if (!chat.privateChat && items.some((a) => a.privateChat))
      return ws.notify(
        "Private attachments cannot be posted in a team thread.",
      );
    F((before) => {
      const next = before.slice();
      return addFiles(next, ...items) ? next : before;
    });
  };
  return (
    <>
      <header className="row">
        <strong className="grow">
          {chat.privateChat ? "Private notes" : "Thread"}
        </strong>
        <button title="Close thread" onClick={close}>
          <X />
        </button>
      </header>
      <div
        className="threadFeed grow"
        data-private-chat={chat.privateChat || undefined}
        {...fileDrop(addReplyFiles)}
      >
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
            {row.feedback === "requested" ? (
              <div className="feedbackRequest">
                <small>
                  {!row.sharedProject
                    ? "Waiting to sync"
                    : active.some((a) => a.request === row)
                      ? "Ready for feedback"
                      : rows.some(
                            (m) =>
                              m.thread === row.thread &&
                              m.branch === row.branch &&
                              typeof m.feedback === "object" &&
                              "close" in m.feedback &&
                              m.feedback.close === row.id,
                          )
                        ? "Feedback closed"
                        : "Feedback unavailable"}
                </small>
                <p>{question(row)}</p>
                {canRequest &&
                  !sharing &&
                  row.sharedProject &&
                  active.some((a) => a.request === row) && (
                    <>
                      <TestResult ws={ws} request={row} />
                      <button
                        className="outline"
                        onClick={async () =>
                          (await confirmRun(
                            "Close this request for everyone? Replies will stay in the thread.",
                          )) &&
                          ws.postComment(
                            chat,
                            parent.id,
                            "Feedback closed: " + question(row).slice(0, 120),
                            [],
                            { feedback: { close: row.id } },
                          )
                        }
                      >
                        Close request
                      </button>
                    </>
                  )}
              </div>
            ) : (
              <p>{row.text}</p>
            )}
            <Chips items={row.attachments} show={preview} />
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
              attachBatch(
                chipsForThread(
                  chat,
                  rows.filter((r) => !skip.includes(r.id)),
                ),
              );
              S(false);
            }}
          >
            <AttachIcon />
            Attach selected
          </button>
        </div>
      ) : (
        <>
          <Chips
            items={files}
            show={preview}
            remove={(i) => F(files.filter((_, idx) => idx !== i))}
          />
          {!chat.privateChat && text.endsWith("@") && (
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
          {(request || (canRequest && !active.length)) && (
            <label className="requestToggle row">
              <input
                type="checkbox"
                checked={request}
                onChange={(e) => ask(e.target.checked)}
              />
              Ask for feedback
            </label>
          )}
          {request && (
            <small>
              {canRequest
                ? "Pin this question in Team work for your teammates."
                : "Reconnect to request feedback, or uncheck this to write a regular reply."}
            </small>
          )}
          <textarea
            autoFocus={focusReply}
            {...fileDrop(addReplyFiles)}
            placeholder={
              chat.privateChat
                ? "Add a private note"
                : request
                  ? "What should teammates check?"
                  : "Reply to teammates only"
            }
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                addReplyFiles(Array.from(e.clipboardData.files, localFile));
              }
            }}
            value={text}
            onChange={(e) => T(e.target.value)}
          />
          <div className="row">
            <FileMenu branch={chat.branch} add={addReplyFiles} />
            <button onClick={() => S(true)}>
              <AttachIcon />
              Attach to chat
            </button>
            <div className="grow" />
            <button
              disabled={
                request
                  ? !canRequest || !text.trim()
                  : !text.trim() && !files.length
              }
              onClick={() => {
                if (request) {
                  if (
                    !canRequest ||
                    !ws.postComment(
                      chat,
                      parent.id,
                      "Feedback requested: " + text.trim(),
                      files,
                      { feedback: "requested" },
                    )
                  )
                    return;
                  ask(false);
                } else if (!ws.comment(chat, parent.id, text, files)) return;
                T("");
                F([]);
              }}
              className="primary"
            >
              {request ? "Request feedback" : "Reply"}
            </button>
          </div>
        </>
      )}
    </>
  );
}
