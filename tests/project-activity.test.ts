import { expect, test } from "bun:test";
import { projectActivity } from "../src/project-activity";
import { Workspace } from "../src/session";
import { addChat, blank, type Message } from "../src/state";

test("activity separates projects sharing a folder and hides private chat details", () => {
  const project = (id: string) =>
    new Workspace(
      "/demo",
      blank(),
      () => {},
      () => {},
      id,
    );
  const local = project("local"),
    team = project("team");
  const a = Object.assign(addChat(local.p, "main"), {
    privateChat: true,
    title: "Private review",
  });
  const b = addChat(team.p, "main");
  const message: Message = {
    id: "one",
    thread: a.id,
    branch: "main",
    author: "Claude",
    at: 1,
    role: "assistant",
    text: "Sensitive",
    events: [{ id: "x", type: "tool", text: "private command" }],
    attachments: [],
    state: "working",
  };
  const profiles = [
    { id: "local", path: "/demo" },
    {
      id: "team",
      path: "/demo",
      server: "https://studio.example.com",
      title: "Studio",
    },
  ];
  local.jobs.set("/demo", {
    message,
    stop: false,
    preparation: new AbortController(),
    started: true,
    complete: Promise.resolve(),
  });
  b.queue = [{ ...b, id: "prompt", root: "/demo", draft: "Private draft" }];
  expect(projectActivity([local], [])[0].rows[0].chat).toBe("Private chat");
  expect(projectActivity([team], profiles)[0].rows[0].status).toBe("Waiting");
  b.queuePaused = true;
  const activity = () => projectActivity([local, team], profiles);
  const [first, second] = activity();
  expect(first.rows[0].chat).toBe("Private chat");
  expect(first.rows[0].tool).toBeUndefined();
  expect(first.location).toBe("This computer");
  expect(second.location).toBe("Team / studio.example.com");
  expect(second.rows[0].status).toBe("Paused");
  expect(JSON.stringify(second.rows)).not.toContain("Private draft");
  team.results.set(b.id, {
    root: "/demo",
    message: { ...message, thread: b.id, state: "failed" },
  });
  expect(activity()[1].rows).toHaveLength(1);
  expect(activity()[1].rows[0].status).toBe("Failed");
  expect(activity()[1].rows[0].queued).toBe(1);
});
