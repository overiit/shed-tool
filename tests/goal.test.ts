import { test, expect } from "bun:test";
import {
  type Goal,
  readGoalReport,
  nextGoalTurn,
  waitForTurn,
} from "../src/goal";
import { addChat, blank, type Message } from "../src/state";
import { projectActivity } from "../src/project-activity";
import { Workspace } from "../src/session";
const goal = (): Goal => ({
  state: "running",
  turn: 1,
  retries: 0,
  branch: "main",
  root: "/game",
  objective: "Fix the oven",
  detail: "",
});
const message = (text: string, state = "done") => ({ text, state }) as Message;
test("completion needs a final status with evidence outside code", () => {
  for (const text of [
    "Progress only",
    "SHED_GOAL: done | ",
    "SHED_GOAL: done | evidence the goal is satisfied",
    "SHED_GOAL: done | OK\nStill working",
    "```\nSHED_GOAL: done | Example\n```",
  ]) {
    const m = message(text),
      g = goal();
    expect(nextGoalTurn(g, m, readGoalReport(m))).toBeGreaterThan(0);
    expect(g.state).toBe("waiting");
  }
  const m = message(
    'Fixed\nSHED_GOAL: done | All tests passed\nSHED_COMMIT: {"paths":["oven.gd"]}',
  );
  const g = goal();
  expect(nextGoalTurn(g, m, readGoalReport(m))).toBe(0);
  expect(g.state).toBe("done");
  expect(m.text).toBe('Fixed\nSHED_COMMIT: {"paths":["oven.gd"]}');
});
test("errors back off and stop, cancellations and permission failures never restart", async () => {
  const g = goal();
  const failure = message("Network error", "failed");
  expect([1, 2, 3, 4].map(() => nextGoalTurn(g, failure))).toEqual([
    5000, 15000, 45000, 0,
  ]);
  expect(g.state).toBe("paused");
  expect(nextGoalTurn(goal(), message("Permission denied", "failed"))).toBe(0);
  expect(nextGoalTurn(goal(), message("Stopped", "interrupted"))).toBe(0);
  const controller = new AbortController();
  const wait = waitForTurn(45000, controller.signal);
  controller.abort();
  await wait;
});
test("paused goals stay visible without exposing private details", () => {
  const ws = new Workspace(
    "/game",
    blank(),
    () => {},
    () => {},
  );
  const c = addChat(ws.p, "main");
  c.goal = { ...goal(), state: "paused" };
  const rows = () => projectActivity([ws], [])[0].rows;
  expect(rows()[0].status).toBe("Paused");
  expect(rows()[0].tool).toBe("Goal turn 1");
  c.privateChat = true;
  expect(rows()[0].tool).toBeUndefined();
  expect(JSON.stringify(rows())).not.toContain("Fix the oven");
  c.closed = true;
  expect(projectActivity([ws], [])).toHaveLength(0);
});
