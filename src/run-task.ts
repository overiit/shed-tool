import { canReport, redactLine } from "./run-report";
import { entry, lanes, type Chat } from "./state";
import type { TerminalTab } from "./terminal";

export type Observations = {
  title: string;
  steps: string;
  expected: string;
  actual: string;
  revision: boolean;
  result: boolean;
};
export const emptyObservations: Observations = {
  title: "",
  steps: "",
  expected: "",
  actual: "",
  revision: false,
  result: false,
};

export function destination(run: TerminalTab, chat: Chat) {
  if (
    !canReport(run, chat) ||
    run.report?.privateThread ||
    ("privateChat" in chat && chat.privateChat) ||
    chat.closed
  )
    return;
  const { p, id, client } = run.project;
  if (!p.chats.includes(chat) || p.active[chat.branch] !== chat.id) return;
  const { config } = p;
  if (
    client &&
    (!config ||
      client.config.url !== config.url ||
      client.config.projectId !== config.projectId)
  )
    return;
  if ((config && !config.projectId) || (!client && run.project.connecting))
    return;
  return JSON.stringify([
    id,
    run.root,
    run.id,
    run.report?.started,
    run.finished,
    chat.id,
    !!client,
    config?.url,
    config?.projectId,
    config && "queueId" in config ? config.queueId : undefined,
  ]);
}
export function runFacts(run: TerminalTab) {
  const info = run.report;
  if (
    !info ||
    run.finished == null ||
    !Number.isFinite(+new Date(run.finished))
  )
    return { revision: "", result: "" };
  const branch = redactLine(info.branch, run.root).replaceAll("`", "'");
  const commit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(info.revision)
    ? info.revision.slice(0, 12)
    : "";
  const dirty = info.changed;
  const revision =
    dirty === undefined ||
    !branch ||
    branch === "[line removed]" ||
    (!commit && info.revision)
      ? ""
      : "`" +
        branch +
        "` / " +
        (commit || "No commits") +
        " / " +
        (dirty === 0
          ? "clean"
          : dirty + " local " + (dirty === 1 ? "change" : "changes"));
  const kind =
    run.shortcut === "test"
      ? "Tests"
      : run.shortcut === "build"
        ? "Build"
        : run.shortcut === "prepare"
          ? "Build before play"
          : run.program?.name === "play"
            ? "Playtest"
            : "Run";
  const outcome = run.launchFailed
    ? "did not start"
    : run.stopped
      ? "stopped"
      : run.exit == null || run.exit < 0
        ? "unknown exit status"
        : run.exit === 0
          ? run.shortcut === "test" || run.shortcut === "build"
            ? "passed"
            : "finished"
          : "failed (exit " + run.exit + ")";
  const finished =
    new Date(run.finished!).toISOString().slice(0, 16).replace("T", " ") +
    " UTC";
  return {
    revision,
    result: kind + " " + outcome + " / " + finished,
  };
}

export function taskText(fields: Observations, run: TerminalTab) {
  const facts = runFacts(run);
  const steps = fields.steps
    .split(/\r?\n/)
    .map((x) => x.trim().replace(/^(?:\d+[.)]|[*+-])\s+/, ""))
    .filter(Boolean)
    .map((text, index) => index + 1 + ". " + text)
    .join("\n");
  return [
    steps && "## Steps to reproduce\n\n" + steps,
    fields.expected.trim() && "## Expected\n\n" + fields.expected.trim(),
    fields.actual.trim() && "## Observed\n\n" + fields.actual.trim(),
    fields.revision &&
      facts.revision &&
      "Last Git status before launch: " + facts.revision,
    fields.result && "Local result: " + facts.result,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function saveRunTask(
  run: TerminalTab,
  chat: Chat,
  fields: Observations,
  approved: { scope: string; title: string; body: string },
) {
  const scope = destination(run, chat);
  if (
    !scope ||
    scope !== approved.scope ||
    !approved.title ||
    approved.title !== fields.title.trim() ||
    approved.body !== taskText(fields, run)
  )
    return;
  const row = {
    ...entry("task", approved.title, approved.body),
    stage: lanes[0],
  };
  run.project.edit(row);
  if (run.project.p.entries.some((item) => item.id === row.id)) return row;
}
