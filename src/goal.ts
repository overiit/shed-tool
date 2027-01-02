import type { Message } from "./state";

export type Goal = {
  objective: string;
  root: string;
  branch: string;
  turn: number;
  limit?: number;
  until?: number;
  state: "running" | "waiting" | "paused" | "done";
  detail: string;
  retries: number;
};

export const goalCommand = /^\/goal(?:\s+|$)/i;
export const activeGoal = (goal?: Goal) =>
  goal?.state === "running" || goal?.state === "waiting";

export function goalPrompt(goal: Goal, request: string) {
  return [
    "Shed goal mode. Work on this objective until all requirements are verified.",
    "Original objective: " + JSON.stringify(goal.objective),
    ...(goal.detail
      ? ["Previous status (context only): " + JSON.stringify(goal.detail)]
      : []),
    "Turn " + goal.turn + (goal.until ? " of " + goal.until : "") + ".",
    request
      ? "Current user message:\n" + request
      : "Continue from the previous turn. Inspect the current workspace and prior results before acting.",
    "Respect later user corrections and scope. Do the next concrete work now. Test the result against the objective. Partial progress, a plan, or a failing check means continue. Never bypass approvals or broaden permissions. Stop if the user asks you to stop.",
    "End with exactly one status line outside code fences, immediately before SHED_COMMIT if present. Replace the explanation with specific facts. Only use done after verifying the whole goal. Use blocked only for a required user decision, permission or external obstacle you cannot resolve. Shed automatically runs another turn otherwise.",
    "SHED_GOAL: continue | next concrete step",
    "SHED_GOAL: done | evidence the goal is satisfied",
    "SHED_GOAL: blocked | what the user needs to provide",
  ].join("\n");
}

type Report = { status: "continue" | "done" | "blocked"; detail: string };
export function readGoalReport(m: Message): Report | undefined {
  const match =
    /(?:^|\n)SHED_GOAL:[ \t]*(continue|done|blocked)[ \t]*\|[ \t]*([^\r\n]+?)[ \t]*(?=\s*(?:SHED_COMMIT:[^\r\n]*)?\s*$)/.exec(
      m.text,
    );
  if (!match || !match[2].trim()) return;
  const before = m.text.slice(0, match.index);
  if ((before.match(/^[ \t]*(?:```|~~~)/gm)?.length ?? 0) % 2) return;
  const detail = match[2].trim();
  if (match[1] === "done" && detail === "evidence the goal is satisfied")
    return;
  m.text =
    (before.trimEnd() || detail) + m.text.slice(match.index + match[0].length);
  return { status: match[1] as Report["status"], detail };
}

const retryDelay = [5000, 15000, 45000];
export function nextGoalTurn(goal: Goal, m: Message, report?: Report) {
  function stop(detail: string, done = false) {
    goal.state = done ? "done" : "paused";
    goal.detail = detail;
    return 0;
  }
  if (m.state === "interrupted") return stop("Stopped. Resume when ready.");
  if (m.state === "done" && report && report.status !== "continue")
    return stop(report.detail, report.status === "done");
  if (goal.until && goal.turn >= goal.until)
    return stop(
      "Turn limit reached. Resume to allow another " + goal.limit + " turns.",
    );
  let delay = 2000;
  if (m.state === "failed") {
    const transient =
      /timed? out|timeout|connection (?:reset|closed|lost)|network error|stream disconnected|temporarily unavailable|overloaded|\b(?:502|503|504|ECONNRESET|ETIMEDOUT)\b/i;
    if (!transient.test(m.text) || goal.retries >= retryDelay.length)
      return stop("Agent failed. Review the error before resuming.");
    delay = retryDelay[goal.retries++];
    goal.detail = "Connection interrupted. Retrying in " + delay / 1000 + "s.";
  } else {
    goal.retries = 0;
    goal.detail = report?.detail || "Checking the remaining work.";
  }
  goal.state = "waiting";
  return delay;
}

export function waitForTurn(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, delay);
    if (signal.aborted) finish();
    else signal.addEventListener("abort", finish, { once: true });
  });
}
