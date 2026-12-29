import type { Message } from "./state";
import type { Workspace } from "./session";
import type { PrimaryRun } from "./terminal";

export type Verdict = "Pass" | "Needs work";
type Review = { request: string; tested: string; verdict: Verdict };
export type Feedback = "requested" | { close: string } | Review;
export type Request = {
  source: Message;
  request: Message;
  summary?: { tested: string; text: string };
};

export function commit(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value) &&
    !/^0+$/.test(value)
  );
}
export function readFeedback(value: unknown): Feedback | undefined {
  if (value === "requested") return value;
  if (
    value &&
    typeof value === "object" &&
    !("close" in value) &&
    "tested" in value &&
    commit(value.tested) &&
    "request" in value &&
    typeof value.request === "string" &&
    value.request.length &&
    value.request.length <= 128 &&
    "verdict" in value &&
    (value.verdict === "Pass" || value.verdict === "Needs work")
  )
    return {
      request: value.request,
      tested: value.tested,
      verdict: value.verdict,
    };
  if (
    value &&
    typeof value === "object" &&
    !("tested" in value) &&
    "close" in value &&
    typeof value.close === "string" &&
    value.close.length > 0 &&
    value.close.length <= 128
  )
    return { close: value.close };
}

export function requestsFor(messages: Message[]) {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const closed = new Set<string>();
  const results = new Map<
    string,
    (Review & Pick<Message, "id" | "at" | "author">)[]
  >();
  const active = new Map<string, Request>();
  for (const m of messages) {
    if (
      m.role !== "comment" ||
      !m.feedback ||
      m.privateChat ||
      m.pin ||
      !m.parent
    )
      continue;
    const source = byId.get(m.parent);
    if (
      !source ||
      source.role === "comment" ||
      source.privateChat ||
      source.thread !== m.thread ||
      source.branch !== m.branch
    )
      continue;
    if (m.feedback === "requested") {
      if (m.text.trim()) active.set(m.id, { source, request: m });
      continue;
    }
    if ("tested" in m.feedback) {
      const target = byId.get(m.feedback.request);
      if (
        target?.feedback === "requested" &&
        target.thread === m.thread &&
        target.parent === m.parent &&
        target.branch === m.branch &&
        m.text === resultText(m.feedback)
      ) {
        let list = results.get(target.id);
        if (!list) results.set(target.id, (list = []));
        list.push({ ...m.feedback, id: m.id, author: m.author, at: m.at });
      }
      continue;
    }
    const target = byId.get(m.feedback.close);
    if (
      target?.feedback === "requested" &&
      target.thread === m.thread &&
      target.parent === m.parent
    )
      closed.add(target.id);
  }
  for (const [id, replies] of results) {
    const row = active.get(id);
    if (!row) continue;
    const latest = replies.reduce((prev, cur) =>
      cur.at > prev.at || (cur.at === prev.at && cur.id > prev.id) ? cur : prev,
    );
    const { tested, verdict } = latest;
    const matching = replies.filter((m) => m.tested === tested);
    const pass = matching.filter((m) => m.verdict === "Pass").length;
    const others = matching.length < replies.length;
    const text =
      matching.length === 1
        ? latest.author + " / " + verdict
        : matching.length +
          " reports / " +
          pass +
          " Pass / " +
          (matching.length - pass) +
          " Needs work";
    row.summary = {
      tested,
      text:
        (others ? "Latest / " : "") +
        text +
        " / " +
        tested.slice(0, 8) +
        (others ? " (more versions in thread)" : ""),
    };
  }
  return [...active.values()]
    .filter((r) => !closed.has(r.request.id))
    .reverse();
}

export const question = (m: Message) =>
  m.text.replace(/^Feedback requested: /, "");

export function resultText(report: Review) {
  return report.verdict + " on commit " + report.tested;
}

type Launch = {
  sha: string;
  branch: string;
  thread: string;
  parent: string;
  text: string;
  exit?: number;
  stopped?: boolean;
  reply?: Message;
};
const launches = new WeakMap<
  NonNullable<Workspace["client"]>,
  WeakMap<Message, Launch>
>();

function matches(ws: Workspace, r: Request) {
  const project = ws.client?.config.projectId;
  return (
    !!project &&
    project === ws.p.config?.projectId &&
    [r.request, r.source].every(
      (m) =>
        !m.privateChat &&
        m.sharedProject === project &&
        !m.attachments.some((a) => a.privateChat),
    ) &&
    ws.p.chats.some(
      (c) =>
        c.id === r.request.thread &&
        c.branch === r.request.branch &&
        !c.privateChat,
    )
  );
}

export function prepareReview(ws: Workspace, run: PrimaryRun) {
  const client = ws.client;
  if (
    !client ||
    !run.shared ||
    !run.approved ||
    !run.tracking?.startsWith("refs/remotes/") ||
    !commit(run.sha)
  )
    return;
  let records = launches.get(client);
  if (!records) launches.set(client, (records = new WeakMap()));
  const pending = new Map<Message, Launch>();
  for (const pair of requestsFor(ws.p.messages)) {
    if (pair.request.branch !== run.branch || !matches(ws, pair)) continue;
    const { branch, thread, text } = pair.request;
    const launch = {
      sha: run.sha,
      branch,
      thread,
      parent: pair.source.id,
      text,
    };
    pending.set(pair.request, launch);
  }
  if (!pending.size) return;
  return {
    started() {
      if (ws.client !== client) return;
      for (const [request, launch] of pending) records.set(request, launch);
      ws.render();
    },
    exited(code: number, stopped = false) {
      if (ws.client !== client) return;
      for (const launch of pending.values()) {
        launch.exit = code;
        launch.stopped = stopped;
      }
      ws.render();
    },
  };
}

export function testFor(ws: Workspace, request: Message) {
  const launch = ws.client && launches.get(ws.client)?.get(request);
  if (
    launch &&
    request.feedback === "requested" &&
    launch.thread === request.thread &&
    launch.parent === request.parent &&
    launch.branch === request.branch &&
    launch.text === request.text &&
    request.sharedProject === ws.client?.config.projectId &&
    !request.privateChat &&
    !ws.isPrivate(request.thread)
  )
    return launch;
}

export async function shareResult(
  ws: Workspace,
  request: Message,
  verdict: Verdict,
  confirm: (prompt: string) => Promise<boolean>,
) {
  const launch = testFor(ws, request);
  if (!launch || launch.reply || !ws.readyToCopy) return;
  const report = { request: request.id, tested: launch.sha, verdict };
  const text = resultText(report);
  if (
    !(await confirm(
      'Share with teammates about "' +
        question(request).slice(0, 120) +
        '"? Only share if you tested this version yourself. No logs, files or drafts are included. ' +
        text,
    ))
  )
    return;
  const pair = requestsFor(ws.p.messages).find((r) => r.request === request);
  const chat = ws.p.chats.find((c) => c.id === launch.thread);
  if (
    !pair ||
    !chat ||
    !matches(ws, pair) ||
    !ws.readyToCopy ||
    launch.reply ||
    testFor(ws, request) !== launch
  )
    return ws.notify(
      "The request, test or connection changed. Review it again.",
    );
  const reply = ws.postComment(chat, launch.parent, text, [], {
    feedback: report,
  });
  if (reply) {
    launch.reply = reply;
    ws.render();
  }
}
