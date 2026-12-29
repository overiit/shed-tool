import { CatchUp } from "./TeamUpdates";
import type { Update } from "./catchup";
import { useEffect, useState, useRef } from "react";
import { GitBranch, MessageSquare, ArrowRight } from "lucide-react";
import type { Workspace } from "./session";
import type { Tree } from "./native";
import { entry, type Entry } from "./state";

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
      if (!localStorage.getItem("shed.workspaceNotice")) {
        localStorage.setItem("shed.workspaceNotice", "seen");
        ws.notify(
          "Team sync shares workspace names and commit IDs. Uncommitted files stay local.",
        );
      }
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
    { title: string; names: Set<string>; at?: number; reports?: Report[] }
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
  return groups;
}
export function SharedWorkspaces({
  ws,
  local,
  follow,
  navigate,
}: {
  ws: Workspace;
  local: Tree[];
  navigate: (page: string, id: string) => void;
  follow: (e: Entry, reports?: Report[]) => void;
}) {
  const [query, filter] = useState(""),
    [error, fail] = useState("");
  const list = useRef<HTMLDivElement>(null);
  function openUpdate(row: Update) {
    fail("");
    const read = () => {
      if (!row.read) {
        row.read = true;
        ws.save();
      }
    };
    if (row.kind === "handoff") {
      const history =
        list.current?.parentElement?.querySelector<HTMLDetailsElement>(
          ".oldRevisions",
        );
      const note = Array.from(
        history?.querySelectorAll<HTMLElement>("[data-revision]") || [],
      ).find((item) => item.dataset.revision === row.id);
      if (!history || !note)
        return fail("This revision is no longer available.");
      history.open = true;
      note.querySelector("button")?.focus({ preventScroll: true });
      note.scrollIntoView({ block: "center" });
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
    filter("");
    requestAnimationFrame(() => {
      const group = Array.from(
        list.current?.querySelectorAll<HTMLElement>("[data-team-branch]") || [],
      ).find((el) => el.dataset.teamBranch === row.branch);
      if (!group) return fail("This workspace is no longer shared.");
      let target: HTMLElement = group;
      if (row.kind === "message") {
        const topic = Array.from(group.querySelectorAll("details")).find(
          (el) => el.dataset.teamChat === row.id,
        );
        if (!topic) return fail("This conversation is no longer shared.");
        topic.open = true;
        const preview = topic.querySelector(".teamPreview");
        if (preview) preview.scrollTop = preview.scrollHeight;
        target = topic.querySelector("summary")!;
      }
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
      read();
    });
  }
  const groups = sharedTrees(ws);
  for (const t of local)
    if (t.branch && !groups.has(t.branch))
      groups.set(t.branch, {
        title: ws.p.titles[t.branch] || t.branch,
        names: new Set(),
      });
  const messages = ws.p.messages.filter(
    (m) => m.sharedProject === ws.p.config?.projectId,
  );
  for (const m of messages)
    if (!groups.has(m.branch))
      groups.set(m.branch, { title: m.branch, names: new Set([m.author]) });
  const jump = (branch: string, thread?: string) => {
    follow(
      { ...entry("task", branch), branch, thread },
      groups.get(branch)?.reports,
    );
  };
  return (
    <div className="sharedSpaces" ref={list}>
      <CatchUp ws={ws} open={openUpdate} />
      <div className="row">
        <h3 className="grow">Workspaces</h3>
        <input
          type="search"
          value={query}
          onChange={(e) => filter(e.target.value)}
          placeholder="Find workspace or person"
        />
      </div>
      <small>
        Read shared chats here. Check the pushed version before opening a
        teammate's work.
      </small>
      {[...groups]
        .filter(([branch, g]) =>
          [branch, g.title, ...g.names]
            .join(" ")
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
        .map(([branch, g]) => {
          const here = local.some((t) => t.branch === branch);
          const chats = ws.p.chats.filter(
            (c) =>
              c.branch === branch && messages.some((m) => m.thread === c.id),
          );
          return (
            <section
              tabIndex={-1}
              data-team-branch={branch}
              key={branch}
              className="sharedSpace"
            >
              <div className="row">
                <GitBranch />
                <div className="grow">
                  <strong>{g.title}</strong>
                  <small>
                    {g.title !== branch ? branch + " / " : ""}
                    {[...g.names].join(", ") || "This device"}
                    {ws.peers.some((p) => p.branch === branch)
                      ? " / Online"
                      : g.at
                        ? " / Last shared " + new Date(g.at).toLocaleString()
                        : ""}
                  </small>
                  {g.reports?.map((report) => (
                    <small key={report.device}>
                      {report.nickname} / {report.head.slice(0, 8)}
                      {here &&
                      local.find((t) => t.branch === branch)?.head !==
                        report.head
                        ? " / Different from this computer"
                        : ""}
                    </small>
                  ))}
                </div>
                <button className="outline" onClick={() => jump(branch)}>
                  {here ? "Check version" : "Get workspace"}
                  <ArrowRight />
                </button>
              </div>
              {chats.map((c) => (
                <details key={c.id} data-team-chat={c.id}>
                  <summary>
                    <MessageSquare />
                    {c.title}
                  </summary>
                  <div className="teamPreview">
                    {messages
                      .filter((m) => m.thread === c.id)
                      .map((m) => (
                        <div key={m.id}>
                          <strong>{m.author}</strong>
                          {m.state && (
                            <small>
                              {m.state === "working" ? "In progress" : m.state}
                            </small>
                          )}
                          <p>
                            {m.text ||
                              m.events.filter((e) => e.type === "update").at(-1)
                                ?.text}
                          </p>
                          {m.attachments.map((a) => a.name).join(", ")}
                        </div>
                      ))}
                  </div>
                  <button
                    className="outline"
                    onClick={() => jump(branch, c.id)}
                  >
                    Continue in workspace
                  </button>
                </details>
              ))}
            </section>
          );
        })}
    </div>
  );
}
