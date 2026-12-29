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
  status: "Running" | "Finished" | "Failed" | "Interrupted" | "Paused";
  queued: number;
  tool?: string;
  privateChat: boolean;
};

function row(
  chat: Chat,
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
  return {
    thread: chat.id,
    root,
    branch: chat.branch,
    privateChat: hidden,
    chat: hidden ? "Private chat" : chat.title || "Chat",
    provider: hidden
      ? "Agent"
      : message?.author || providers[queue[0]?.agent ?? chat.agent],
    status: running
      ? "Running"
      : state === "failed"
        ? "Failed"
        : queue.length
          ? "Paused"
          : state === "done"
            ? "Finished"
            : "Interrupted",
    queued: queue.length,
    tool: event ? activityLabel(event).label : undefined,
  };
}

export function projectActivity(projects: Workspace[], profiles: ProjectRef[]) {
  const groups = [];
  for (const ws of projects) {
    const ref = profiles.find((r) => r.id === ws.id);
    if (!ref) continue;
    const items = new Map<string, ActivityRow>();
    const chats = new Map(ws.p.chats.map((c) => [c.id, c]));
    for (const [root, job] of ws.jobs) {
      const chat = chats.get(job.message.thread);
      if (chat) items.set(chat.id, row(chat, root, job.message, true));
    }
    for (const result of ws.results.values()) {
      const chat = chats.get(result.message.thread);
      if (chat && !items.has(chat.id))
        items.set(chat.id, row(chat, result.root, result.message));
    }
    for (const chat of chats.values()) {
      const queued = chat.queue?.[0];
      if (queued && !items.has(chat.id))
        items.set(chat.id, row(chat, queued.root));
    }
    if (items.size)
      groups.push({
        ws,
        name: projectName(ref),
        location: projectLocation(ref),
        rows: [...items.values()],
      });
  }
  return groups;
}
