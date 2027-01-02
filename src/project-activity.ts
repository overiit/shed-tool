import { type Chat, type Message, providers } from "./state";
import type { Workspace } from "./session";
import { projectName, projectLocation, type ProjectRef } from "./projects";
import { activityLabel } from "./Activity";

export type ActivityRow = {
  thread: string;
  root: string;
  branch: string;
  chat: string;
  provider: string;
  at: number;
  paused: boolean;
  status:
    "Waiting" | "Running" | "Finished" | "Failed" | "Interrupted" | "Paused";
  queued: number;
  tool?: string;
  privateChat: boolean;
};

function row(
  chat: Pick<
    Chat,
    "id" | "agent" | "goal" | "queue" | "queuePaused" | "branch" | "title"
  > & { privateChat?: boolean },
  root: string,
  message?: Message,
  running = false,
): ActivityRow {
  const hidden =
    ("privateChat" in chat && !!chat.privateChat) ||
    !!(message && "privateChat" in message && message.privateChat);
  const event =
    running &&
    !hidden &&
    message?.events.findLast((e) => !e.usage && e.type !== "update");
  const queue = chat.queue ?? [];
  const state = message?.state;
  const goal = chat.goal;
  const pausedGoal = goal?.state === "paused" && !running;
  const tool = event ? activityLabel(event).label : undefined;
  return {
    thread: chat.id,
    root,
    branch: chat.branch,
    privateChat: hidden,
    chat: hidden ? "Private chat" : chat.title || "Chat",
    provider: hidden
      ? "Agent"
      : message?.author || providers[queue[0]?.agent ?? chat.agent],
    at: message?.at || 0,
    paused: !!chat.queuePaused,
    status: running
      ? "Running"
      : pausedGoal
        ? "Paused"
        : state === "failed"
          ? "Failed"
          : state === "interrupted"
            ? "Interrupted"
            : queue.length
              ? chat.queuePaused
                ? "Paused"
                : "Waiting"
              : state === "done"
                ? "Finished"
                : "Interrupted",
    queued: queue.length,
    tool:
      !hidden && goal && (pausedGoal || message?.goalTurn)
        ? ["Goal turn " + (message?.goalTurn || goal.turn), tool]
            .filter(Boolean)
            .join(" / ")
        : tool,
  };
}

function rank(row: ActivityRow) {
  return row.status === "Finished"
    ? 2
    : row.status === "Running" || row.status === "Waiting"
      ? 1
      : 0;
}
export function projectActivity(projects: Workspace[], profiles: ProjectRef[]) {
  const groups = [];
  for (const ws of projects) {
    const c = ws.p.config || ws.p.previousLink;
    const ref = profiles.find((r) => r.id === ws.id) || {
      id: ws.id,
      path: ws.key,
      server: c?.url,
      title: ws.session?.project.name,
    };
    const items = new Map<string, ActivityRow>();
    const chats = new Map(ws.p.chats.map((c) => [c.id, c]));
    for (const [root, job] of ws.jobs) {
      const chat = chats.get(job.message.thread) || {
        id: job.message.thread,
        branch: job.message.branch,
        title: "Chat",
        agent: 0,
        privateChat: true,
      };
      items.set(chat.id, row(chat, root, job.message, true));
    }
    for (const result of ws.results.values()) {
      const chat = chats.get(result.message.thread);
      if (chat && !items.has(chat.id))
        items.set(chat.id, row(chat, result.root, result.message));
    }
    for (const chat of chats.values()) {
      const queued = chat.queue?.[0];
      const root =
        queued?.root ||
        (!chat.closed && chat.goal?.state === "paused" && chat.goal.root);
      if (root && !items.has(chat.id)) items.set(chat.id, row(chat, root));
    }
    if (items.size)
      groups.push({
        ws,
        name: projectName(ref),
        location: projectLocation(ref),
        rows: [...items.values()].sort(
          (a, b) => rank(a) - rank(b) || b.at - a.at,
        ),
      });
  }
  return groups;
}
