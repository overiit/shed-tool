import { requestsFor, question, testFor } from "./feedback";
import { ResponseText } from "./response";
import { CatchUp } from "./TeamUpdates";
import { NoteLinks, photoNotes } from "./PhotoNotes";
import type { NoteView } from "./pins";
import { Gallery, reviewable, type Attachment } from "./media";
import { activityFor, unseen } from "./catchup";
import type { Update } from "./catchup";
import { useEffect, useState, useRef } from "react";
import { GitBranch, MessageSquare, ArrowRight, Play } from "lucide-react";
import type { Workspace } from "./session";
import type { Tree } from "./native";
import { entry, type Entry, type Message } from "./state";

export type SharedTree = { branch: string; title: string; head?: string };
export type Report = { nickname: string; head: string; device: string };
export type Inventory = {
  device: string;
  nickname: string;
  trees: SharedTree[];
  at: number;
};
export function inventory(value: unknown): value is SharedTree[] {
  return (
    Array.isArray(value) &&
    value.length <= 2048 &&
    value.every(
      (t) =>
        typeof t?.branch === "string" &&
        t.branch.length > 0 &&
        t.branch.length <= 512 &&
        typeof t.title === "string" &&
        t.title.length <= 256 &&
        (t.head === undefined ||
          (typeof t.head === "string" &&
            /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(t.head))),
    )
  );
}
export function useWorkspaceList(ws: Workspace, visible: Tree[]) {
  const client = ws.client;
  const body = JSON.stringify(
    visible
      .filter((t) => t.branch)
      .map((t) => ({
        branch: t.branch,
        head: t.head && !/^0+$/.test(t.head) ? t.head : undefined,
        title: ws.p.titles[t.branch] || t.branch,
      })),
  );
  useEffect(() => {
    if (!client || ws.status !== "Connected") return;
    const timer = setTimeout(() => {
      if (client === ws.client)
        void client
          .publish("workspaces", JSON.parse(body), { branch: "project" })
          .catch((e) => ws.notify(String(e)));
    }, 400);
    return () => clearTimeout(timer);
  }, [client, body, ws.status]);
}
export function sharedTrees(ws: Workspace) {
  const groups = new Map<
    string,
    {
      title: string;
      names: Set<string>;
      at?: number;
      reports?: Report[];
      handoff?: Entry;
    }
  >();
  const add = (
    branch: string,
    title: string,
    nick: string,
    at = 0,
    head?: string,
    device?: string,
  ) => {
    const group = groups.get(branch) || { title, names: new Set<string>() };
    group.names.add(nick);
    if (head && device)
      (group.reports ??= []).push({ nickname: nick, head, device });
    group.at = Math.max(group.at || 0, at);
    groups.set(branch, group);
  };
  for (const member of ws.p.teamTrees || [])
    if (member.device !== ws.client?.profile.deviceId)
      for (const tree of member.trees)
        add(
          tree.branch,
          tree.title,
          member.nickname,
          member.at,
          tree.head,
          member.device,
        );
  for (const peer of ws.peers) add(peer.branch, peer.branch, peer.nickname);
  for (const row of ws.p.entries) {
    if (
      row.type === "handoff" &&
      row.branch &&
      !row.deleted &&
      !row.localOnly &&
      !row.awaitingEcho &&
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(row.body) &&
      row.sharedProject &&
      row.sharedProject === ws.p.config?.projectId
    ) {
      if (!groups.has(row.branch))
        add(row.branch, row.branch, "Shared revision");
      const current = groups.get(row.branch)!;
      current.at = Math.max(current.at || 0, row.updated);
      if (!current.handoff || current.handoff.updated < row.updated)
        current.handoff = row;
    }
  }
  return groups;
}
export function visibleToTeam(m: Message, ws: Workspace) {
  return (
    !m.privateChat &&
    !ws.isPrivate(m.thread) &&
    !!m.sharedProject &&
    m.sharedProject === ws.p.config?.projectId &&
    !m.attachments.some((a) => a.privateChat)
  );
}
type Replies = {
  ws: Workspace;
  thread?: string;
  notes?: NoteView;
  select: (m?: Message | NoteView) => void;
  attach: (file: Attachment) => void;
};
export function SharedWorkspaces({
  visit,
  test,
  running,
  replies,
  ws,
  local,
  follow,
  navigate,
  openFile,
  selected,
  revisions,
  summary,
  controls,
}: {
  visit: number;
  test?: (branch: string, reports: Report[]) => void;
  running?: string;
  replies: Replies;
  openFile: (item: Attachment) => void;
  selected?: string;
  revisions: React.ReactNode;
  summary: React.ReactNode;
  controls: React.ReactNode;
  ws: Workspace;
  local: Tree[];
  navigate: (page: string, id: string) => void;
  follow: (e: Entry, reports?: Report[]) => void;
}) {
  const [query, filter] = useState(""),
    [error, fail] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const [tab, view] = useState("Workspaces");
  const [branch, choose] = useState(selected || "");
  const [topic, selectTopic] = useState("");
  const [reading, readPane] = useState(!!selected);
  function pick(name: string, thread = "") {
    choose(name);
    replies.select();
    selectTopic(thread);
    readPane(true);
    view("Workspaces");
  }
  useEffect(() => {
    if (selected) {
      filter("");
      filterRequests(false);
      pick(selected);
    }
  }, [selected, visit]);
  function openUpdate(row: Update) {
    fail("");
    const read = () => {
      if (!row.read) {
        row.read = true;
        ws.render();
        void ws.flush();
      }
    };
    if (row.kind === "handoff") {
      const note = Array.from(
        list.current?.querySelectorAll<HTMLElement>("[data-revision]") || [],
      ).find((item) => item.dataset.revision === row.id);
      if (!note) return fail("This revision is no longer available.");
      view("Revisions");
      requestAnimationFrame(() => note.querySelector("button")?.focus());
      read();
      return;
    }
    if (row.kind === "task" || row.kind === "doc") {
      if (ws.p.deferredEntries?.["id:" + row.id]) {
        return fail(
          "Your edits are still syncing. Check Team sync before opening this update.",
        );
      }
      const entry = ws.p.entries.find(
        (item) =>
          item.id === row.id &&
          item.sharedProject === ws.p.config?.projectId &&
          item.type === row.kind &&
          !item.deleted,
      );
      if (!entry) return fail("This update is no longer available.");
      navigate(row.kind === "task" ? "Tasks" : "Docs", entry.id);
      read();
      return;
    }
    if (!groups.has(row.branch))
      return fail("This workspace is no longer shared.");
    if (
      row.kind === "message" &&
      !threads.get(row.branch)?.some((c) => c.id === row.id)
    )
      return fail("This conversation is no longer shared.");
    filter("");
    filterRequests(false);
    pick(row.branch, row.kind === "message" ? row.id : "");
    read();
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(".teamDetail h3")?.focus(),
    );
  }
  const groups = sharedTrees(ws);
  for (const t of local)
    if (t.branch && !groups.has(t.branch))
      groups.set(t.branch, {
        title: ws.p.titles[t.branch] || t.branch,
        names: new Set(),
      });
  const messages = ws.p.messages.filter((m) => visibleToTeam(m, ws));
  for (const m of messages)
    if (!groups.has(m.branch))
      groups.set(m.branch, { title: m.branch, names: new Set([m.author]) });
  const conversations = new Map<string, Message[]>();
  for (const m of messages) {
    let list = conversations.get(m.thread);
    if (!list) conversations.set(m.thread, (list = []));
    list.push(m);
  }
  const threads = new Map<string, typeof ws.p.chats>();
  for (const chat of ws.p.chats) {
    if (!conversations.has(chat.id) || chat.privateChat) continue;
    let list = threads.get(chat.branch);
    if (!list) threads.set(chat.branch, (list = []));
    list.push(chat);
  }
  const asks = requestsFor(messages).filter((r) =>
    threads.get(r.source.branch)?.some((c) => c.id === r.source.thread),
  );
  const byBranch = new Map<string, typeof asks>();
  for (const entry of asks) {
    const key = entry.source.branch;
    let rows = byBranch.get(key);
    if (!rows) byBranch.set(key, (rows = []));
    rows.push(entry);
  }
  const [requestsOnly, filterRequests] = useState(false);
  useEffect(() => {
    if (!asks.length) filterRequests(false);
  }, [asks.length]);
  const names = query.trim().toLowerCase().split(/\s+/);
  const hits = [...groups].filter(([key, group]) => {
    const open = byBranch.get(key) || [];
    if (requestsOnly && !open.length) return false;
    const text = [
      ...open.flatMap((r) => [r.request.author, question(r.request)]),
      key,
      group.title,
      group.handoff?.body,
      group.handoff?.title,
      ...group.names,
      ...(threads.get(key) || []).map((c) => c.title),
    ]
      .join(" ")
      .toLowerCase();
    return names.every((n) => text.includes(n));
  });
  const name =
    branch ||
    [...groups.keys()].find((key) => threads.has(key)) ||
    groups.keys().next().value ||
    "";
  const info = groups.get(name);
  const handoff = info?.handoff;
  const topics = threads.get(name) || [];
  const current = topics.find((c) => c.id === topic) ?? topics[0];
  const conversation = current && conversations.get(current.id);
  const latest = conversation?.findLast(
    (m) => !m.parent && m.role !== "comment",
  );
  useEffect(() => {
    if (!branch && name) choose(name);
    if (current && !topic) selectTopic(current.id);
  }, [branch, name, current?.id, topic]);
  useEffect(() => {
    replies.select();
  }, [tab, name, reading]);
  useEffect(() => {
    if (replies.thread && current?.id !== replies.thread) replies.select();
  }, [current?.id, replies.thread]);
  const here = local.find((t) => t.branch === name);
  const jump = (thread?: string) =>
    follow({ ...entry("task", name), branch: name, thread }, info?.reports);
  const count = unseen(ws.p).length;
  return (
    <section
      className="teamView grow flexcol"
      ref={list}
      aria-label="Team work"
    >
      <header>
        <div className="row">
          <h2 className="grow">Team work</h2>
          {controls}
        </div>
        <div className="teamConnection row">
          <span data-connected={ws.status === "Connected"}>{ws.status}</span>
          <span>{ws.p.config && new URL(ws.p.config.url).host}</span>
          {ws.peers.length > 0 && <span>{ws.peers.length} online</span>}
        </div>
        <nav className="row" aria-label="Team views">
          {["Workspaces", "Activity", "Revisions"].map((label) => (
            <button
              key={label}
              aria-pressed={tab === label}
              onClick={() => {
                fail("");
                view(label);
              }}
            >
              {label}
              {label === "Activity" && count > 0 && <small>{count}</small>}
            </button>
          ))}
        </nav>
      </header>
      {error && <p role="alert">{error}</p>}
      {tab === "Workspaces" && (
        <div className={"teamSplit grow" + (reading && info ? " viewing" : "")}>
          <div className="teamBranches flexcol">
            <input
              aria-label="Find workspace or person"
              placeholder="Find workspace, person or chat"
              value={query}
              onChange={(e) => {
                filter(e.target.value);
              }}
            />
            {(asks.length > 0 || requestsOnly) && (
              <button
                className="requestFilter"
                aria-pressed={requestsOnly}
                onClick={() => filterRequests(!requestsOnly)}
              >
                Ready for feedback <strong>{asks.length}</strong>
              </button>
            )}
            <div className="teamResults">
              {hits.map(([key, g]) => (
                <button
                  key={key}
                  className="sharedSpace"
                  data-team-branch={key}
                  aria-pressed={name === key}
                  onClick={() =>
                    pick(
                      key,
                      key === name && !requestsOnly
                        ? current?.id
                        : byBranch.get(key)?.[0].source.thread,
                    )
                  }
                >
                  <GitBranch />
                  <span className="grow">
                    <strong title={g.title}>{g.title}</strong>
                    {byBranch.has(key) && (
                      <small className="requestLabel">Ready for feedback</small>
                    )}
                    <small>{[...g.names].join(", ") || "This device"}</small>
                  </span>
                  {ws.peers.some((p) => p.branch === key) ? (
                    <small className="online">Online</small>
                  ) : g.at ? (
                    <time title={new Date(g.at).toLocaleString()}>
                      {new Date(g.at).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </time>
                  ) : null}
                </button>
              ))}
              {!hits.length && (
                <p>
                  {query
                    ? "No matching workspaces"
                    : "No workspaces shared yet."}
                </p>
              )}
            </div>
          </div>
          {!info && name && (
            <p className="teamEmpty">
              This workspace is no longer shared.{" "}
              <button
                onClick={() => {
                  choose("");
                  selectTopic("");
                  readPane(false);
                }}
              >
                All workspaces
              </button>
            </p>
          )}
          {info && (
            <section key={name} className="teamDetail flexcol">
              <div className="teamTopic">
                <button className="teamReturn" onClick={() => readPane(false)}>
                  All workspaces
                </button>
                <div className="row wrap teamTestRow">
                  <h3 className="grow" tabIndex={-1}>
                    {info.title}
                  </h3>
                  <button className="outline" onClick={() => jump()}>
                    {handoff
                      ? "Check latest push"
                      : here
                        ? "Check version"
                        : "Get workspace"}
                    <ArrowRight />
                  </button>
                  {test && (
                    <button
                      className="primary"
                      title={
                        running
                          ? "Show active test for " + running
                          : "Check the Git server, then review a temporary copy before running"
                      }
                      onClick={() => test(name, info.reports || [])}
                    >
                      <Play />
                      {running
                        ? "Show test / " + running
                        : "Test pushed version"}
                    </button>
                  )}
                </div>
                {(name !== info.title || here?.head) && (
                  <small>
                    {[
                      name !== info.title ? name : "",
                      here?.head
                        ? here.head.slice(0, 8) + " on this device"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" / ")}
                  </small>
                )}
                {info.reports?.map((report) => (
                  <small key={report.device}>
                    {report.nickname} / {report.head.slice(0, 8)}
                    {here?.head && here.head !== report.head
                      ? " / Different from this computer"
                      : ""}
                  </small>
                ))}
                {handoff && (
                  <div className="handoffResume row wrap">
                    <div className="grow">
                      <small>
                        Shared revision /{" "}
                        <code title={handoff.body}>
                          {handoff.body.slice(0, 8)}
                        </code>
                      </small>
                      <span>{handoff.handoffNote || handoff.title}</span>
                    </div>
                    <button className="outline" onClick={() => follow(handoff)}>
                      Continue from revision <ArrowRight />
                    </button>
                  </div>
                )}
                {topics.length > 1 && (
                  <select
                    aria-label="Shared conversation"
                    value={current?.id}
                    onChange={(e) => {
                      replies.select();
                      selectTopic(e.target.value);
                    }}
                  >
                    {topics.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                )}
                {topics.length === 1 && (
                  <div className="row teamChatName">
                    <MessageSquare />
                    {current.title}
                  </div>
                )}
              </div>
              {current ? (
                <>
                  {byBranch.has(name) && (
                    <div className="teamQuestions">
                      {byBranch
                        .get(name)
                        ?.map(({ source, request, summary }) => {
                          const test = testFor(ws, request);
                          return (
                            <button
                              key={request.id}
                              onClick={() => {
                                selectTopic(source.thread);
                                replies.select(source);
                              }}
                            >
                              <MessageSquare />
                              <span>
                                <small>
                                  Feedback requested by {request.author}
                                </small>
                                <strong>{question(request)}</strong>
                                {summary && (
                                  <small
                                    className="lastResult"
                                    title={summary.tested}
                                  >
                                    {summary.text}
                                  </small>
                                )}
                                {test && !test.reply && (
                                  <small>
                                    Share your result for {test.sha.slice(0, 8)}
                                  </small>
                                )}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  )}
                  <Transcript
                    key={current.id}
                    replies={replies}
                    messages={conversation!}
                    openFile={openFile}
                  />
                  <footer className="row">
                    {latest && (
                      <ReplyToLatest
                        key={latest.thread}
                        latest={latest}
                        messages={conversation!}
                        replies={replies}
                      />
                    )}
                    <small className="grow">Teammates only</small>
                    <button onClick={() => jump(current.id)}>
                      Continue in workspace
                      <ArrowRight />
                    </button>
                  </footer>
                </>
              ) : (
                <div className="teamEmpty">
                  <MessageSquare />
                  <h3>No shared conversations</h3>
                  <p>
                    Team chats on this branch will appear here. Private chats
                    stay on their original device.
                  </p>
                </div>
              )}
            </section>
          )}
        </div>
      )}
      {tab === "Activity" && (
        <section className="teamActivity">
          {activityFor(ws.p)?.rows.length ? (
            <CatchUp ws={ws} open={openUpdate} />
          ) : (
            <p>No updates from teammates yet.</p>
          )}
          {summary}
        </section>
      )}
      <section className="teamRevisions" hidden={tab !== "Revisions"}>
        {revisions}
      </section>
    </section>
  );
}

function ReplyToLatest({
  latest,
  messages,
  replies,
}: {
  latest: Message;
  messages: Message[];
  replies: Replies;
}) {
  const [held, hold] = useState<string>();
  const target = (held && messages.find((m) => m.id === held)) || latest;
  const name = target.author?.trim();
  const label =
    !name || name === replies.ws.client?.profile.nickname
      ? "Add to thread"
      : "Reply to " + name;
  const excerpt = (
    target.text ||
    target.attachments[0]?.name ||
    "Message"
  ).slice(0, 100);
  return (
    <button
      className="outline teamCompose"
      aria-label={label}
      title={label + " about " + excerpt}
      onPointerEnter={() => hold(target.id)}
      onPointerLeave={(e) => {
        if (document.activeElement !== e.currentTarget) hold(undefined);
      }}
      onFocus={() => hold(target.id)}
      onBlur={() => hold(undefined)}
      onClick={() => {
        replies.select(target);
        hold(undefined);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLTextAreaElement>(".discussionPane textarea")
            ?.focus(),
        );
      }}
    >
      <MessageSquare />
      <span>{label}</span>
      <span className="replyExcerpt">{excerpt}</span>
    </button>
  );
}

export function Transcript({
  replies,
  messages,
  openFile,
}: {
  replies?: Replies;
  messages: Message[];
  openFile?: (item: Attachment) => void;
}) {
  const feed = useRef<HTMLDivElement>(null);
  const nearEnd = useRef(true);
  const [count, expand] = useState(60);
  const ids = new Set(messages.map((m) => m.id));
  const responses = new Map<string, Message[]>();
  if (replies)
    for (const m of messages) {
      if (!m.parent) continue;
      let rows = responses.get(m.parent);
      if (!rows) responses.set(m.parent, (rows = []));
      rows.push(m);
    }
  const topLevel = replies
    ? messages.filter((m) => !m.parent || !ids.has(m.parent))
    : messages;
  const displayed = openFile ? topLevel.slice(-count) : topLevel;
  useEffect(() => {
    const el = feed.current;
    if (openFile && el && nearEnd.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, !!openFile]);
  return (
    <div
      className="teamPreview"
      ref={feed}
      onScroll={(e) => {
        const el = e.currentTarget;
        nearEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
    >
      {openFile && topLevel.length > count && (
        <button className="outline" onClick={() => expand(count + 60)}>
          Show earlier messages
        </button>
      )}
      {displayed.map((m, i) => (
        <div key={m.id} className={replies ? "teamPost" : undefined}>
          {replies && (
            <>
              {(!i ||
                new Date(displayed[i - 1].at).toDateString() !==
                  new Date(m.at).toDateString()) && (
                <time className="teamDay">
                  {new Date(m.at).toLocaleDateString(undefined, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </time>
              )}
              <span className="teamInitial" aria-hidden="true">
                {Array.from(m.author?.trim() || "?")[0]?.toUpperCase()}
              </span>
            </>
          )}
          {replies && m.parent && <small>Original message unavailable</small>}
          <strong>{m.author}</strong>
          {openFile && (
            <time title={new Date(m.at).toLocaleString()}>
              {new Date(m.at).toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
              })}
            </time>
          )}
          {m.state && (
            <small>{m.state === "working" ? "In progress" : m.state}</small>
          )}
          {m.role === "assistant" && m.text ? (
            <ResponseText text={m.text} readOnly />
          ) : (
            <p>
              {m.text ||
                m.events.filter((e) => e.type === "update").at(-1)?.text}
            </p>
          )}
          {openFile && replies && (
            <TeamReplies
              message={m}
              messages={messages}
              direct={responses.get(m.id) ?? []}
              replies={replies}
              openFile={openFile}
            />
          )}
          {openFile
            ? m.attachments
                .filter((f) => !replies || !reviewable(f))
                .map((file, i) => (
                  <button
                    className="teamFile"
                    key={i}
                    onClick={() => openFile(file)}
                  >
                    <span>{file.name}</span>
                  </button>
                ))
            : !!m.attachments.length && (
                <small>
                  Files: {m.attachments.map((a) => a.name).join(", ")}
                </small>
              )}
        </div>
      ))}
    </div>
  );
}
function TeamReplies({
  direct,
  message,
  messages,
  replies,
  openFile,
}: {
  message: Message;
  direct: Message[];
  messages: Message[];
  replies: Replies;
  openFile: (item: Attachment) => void;
}) {
  const { select, ws, attach, notes } = replies;
  const files = message.attachments.filter(reviewable);
  const comments = direct.filter((m) => !m.pin && !m.feedback);
  const last = comments.at(-1);
  const notesRows = direct.some((m) => m.pin) ? messages : direct;
  return (
    <>
      {!!files.length && (
        <Gallery
          items={files}
          notes={photoNotes(message, notesRows, notes, select)}
          attach={attach}
          open={openFile}
        />
      )}
      <NoteLinks parent={message} rows={notesRows} ws={ws} select={select} />
      <button className="teamReply" onClick={() => select(message)}>
        <MessageSquare />
        {comments.length
          ? comments.length === 1
            ? "1 reply"
            : comments.length + " replies"
          : "Reply"}
        {last && (
          <span className="lastComment">
            <strong>{last.author}</strong>{" "}
            {last.text || last.attachments[0]?.name}
          </span>
        )}
      </button>
    </>
  );
}
