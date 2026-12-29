import type { CheckInput } from "./check-meta";
import type { Terminal } from "@xterm/xterm";
import type { Repo } from "./native";
import type { Chat } from "./state";
import type { TerminalTab } from "./terminal";

export type RunDetails = {
  branch: string;
  revision: string;
  changed?: number;
  started: number;
  privateThread?: string;
  read?: () => string;
};

export function describeRun(
  repo: Repo,
  chat: Chat,
  checking: boolean,
): RunDetails {
  return {
    branch: checking ? "unverified" : repo.branch || "detached",
    revision: checking ? "" : repo.head,
    changed: checking ? undefined : repo.changes.length,
    started: Date.now(),
    privateThread:
      "privateChat" in chat && chat.privateChat ? chat.id : undefined,
  };
}

export function canReport(tab: TerminalTab, chat: Chat) {
  return (
    !!tab.report &&
    tab.finished != null &&
    tab.exit != null &&
    (!tab.report.privateThread || tab.report.privateThread === chat.id)
  );
}

const assignment =
  /(?:pass(?:word|wd|phrase)?|pwd|authorization|cookie|secret|token|(?:api|owner|access|private|secret)[ _-]?key|credentials?|x-auth|[?&]sig)["']?\s*[:=]/i;
const credential =
  /(?:bearer\s+|--(?:password|pass|token|api-key|secret)\s+|private key-----|:\/\/[^/\s]+@|\b(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA|xox[baprs]-|eyJ)[\w.-]{8,})/i;
const hidden = "[line removed]";
export function redactLine(value: string, root: string) {
  let line = value
    .replace(
      /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,
      "",
    )
    .trimEnd();
  if (root) {
    const path = root
      .replace(/\\/g, "/")
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replaceAll("/", "[\\\\/]");
    line = line.replace(new RegExp(path, "gi"), "<workspace>");
  }
  if (
    assignment.test(line) ||
    credential.test(line) ||
    line
      .split(/\s+/)
      .some(
        (word) =>
          /^[A-Za-z0-9+_=-]{32,}$/.test(word) &&
          !/^(?:[\da-f]{40}|[\da-f]{64}|[-_=]+)$/i.test(word),
      )
  )
    return hidden;
  return line.replace(
    /(?:[A-Za-z]:[\\/][Uu]sers|\/(?:home|Users))[\\/][^\\/\s:]+/g,
    "~",
  );
}

export function logTail(term: Terminal, root: string, command?: string) {
  const buffer = term.buffer.normal;
  const lines: string[] = [];
  let wrapped = "",
    size = 0;
  for (let i = buffer.length - 1; i >= Math.max(0, buffer.length - 500); i--) {
    const line = buffer.getLine(i);
    if (!line) continue;
    if (wrapped.length < 8192)
      wrapped = line.translateToString(!wrapped) + wrapped;
    if (line.isWrapped) continue;
    if (!wrapped.trim() && !lines.length) {
      wrapped = "";
      continue;
    }
    if (
      /^(Microsoft Windows \[Version |\(c\) Microsoft Corporation\.|Process exited with code )/i.test(
        wrapped,
      ) ||
      (command &&
        i < 6 &&
        (wrapped.trim() === command.trim() ||
          wrapped.trim().endsWith(">" + command.trim())))
    ) {
      wrapped = "";
      continue;
    }
    const previous =
      i > 0 ? buffer.getLine(i - 1)?.translateToString(true) || "" : "";
    const splitKey =
      (assignment.test(previous) && /[:=]\s*$/.test(previous)) ||
      (!assignment.test(previous) &&
        !assignment.test(wrapped) &&
        assignment.test(previous.slice(-32) + wrapped.slice(0, 32)));
    const safe =
      wrapped.length >= 8192 || splitKey ? hidden : redactLine(wrapped, root);
    wrapped = "";
    if (lines.length >= 60 || size + safe.length > 6000) {
      lines.unshift("[earlier output omitted]");
      break;
    }
    size += safe.length + 1;
    lines.unshift(safe);
  }
  return lines.join("\n");
}

export function runTitle(t: TerminalTab) {
  return redactLine(t.name || "Run", t.root).slice(0, 100);
}
export function runSummary(t: TerminalTab) {
  const run = t.report!;
  const changes =
    run.changed === undefined
      ? "unverified"
      : run.changed
        ? run.changed + (run.changed === 1 ? " changed file" : " changed files")
        : "clean";
  const revision = run.revision
    ? run.revision.slice(0, 12)
    : run.changed === undefined
      ? "unknown"
      : "no commits";
  return [
    "Local run: " + runTitle(t),
    "Branch: " + redactLine(run.branch, t.root),
    "Last Git status before launch: " + revision + " / " + changes,
    "Started: " + new Date(run.started).toISOString(),
    "Finished: " + new Date(t.finished!).toISOString(),
    t.launchFailed
      ? "Launch failed"
      : (t.stopped ? "Stopped / " : "") + "Exit code: " + t.exit,
  ].join("\n");
}

export async function prepareRunCheck(
  report: RunDetails | undefined,
  before: () => Promise<CheckInput>,
  cancelled: () => boolean,
) {
  if (report) {
    report.branch = "unverified";
    report.revision = "";
    report.changed = undefined;
  }
  const input = await before();
  if (cancelled()) return;
  const revision = input.revision;
  if (report && revision && revision.branch) {
    report.branch =
      revision.branch === "(detached)" ? "detached" : revision.branch;
    report.revision = revision.head;
    report.changed = revision.dirty;
  }
  return input;
}
