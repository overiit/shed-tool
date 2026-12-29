import { useTerminalPool, stopTerminal } from "../src/terminal";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Workspace } from "../src/session";
import { blank } from "../src/state";
import { SharedWorkspaces } from "../src/SharedWorkspaces";
import { PrimaryTest } from "../src/PrimaryTest";
import { Modal } from "../src/ui";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import { Discussion } from "../src/chat";

const project = blank();
const ws = new Workspace("kitchen", project, () => {}, console.error);
const root = createRoot(document.getElementById("root"));
const local = [
  { branch: "main" },
  { branch: "lighting" },
  { branch: "service" },
];
function Fixture() {
  const terminals = useTerminalPool();
  window.shell = (mode) => {
    window.mode = mode;
    window.input = [];
    window.releaseInput = undefined;
    window.shellFailed = false;
    terminals.start(ws, {
      id: crypto.randomUUID(),
      root: "/demo",
      preview: {
        branch: "lighting",
        sha: "89ab3201955d42af6ceedd9d6f89d22f80041b25",
        tracking: "refs/remotes/origin/lighting",
        shared: true,
        remote: false,
        approved: true,
      },
      cmd: "test app",
    });
  };
  window.shellFailed = !!terminals.tabs.at(-1)?.launchFailed;
  window.cancelledShell = terminals.tabs.at(-1)?.exit === 130;
  window.stopShell = async () => {
    const tab = terminals.tabs.at(-1);
    await stopTerminal(tab);
    await emit("pty", { id: tab.id, closed: true, exit: 130 });
  };
  const [preview, review] = useState();
  const [parent, select] = useState();
  const [, render] = useState(0);
  ws.render = () => render((i) => i + 1);
  const chat = project.chats.find((c) => c.id === parent?.thread);
  return (
    <div className="desktop shell" style={{ display: "flex", height: "100vh" }}>
      {terminals.hosts}
      <div
        className="work row grow"
        style={{ minWidth: 0, alignItems: "stretch" }}
      >
        <SharedWorkspaces
          test={(branch, reports) => review({ branch, reports })}
          openFile={() => {}}
          selected="lighting"
          ws={ws}
          local={local}
          replies={{ ws, select }}
        />
        {preview && (
          <Modal title="Test pushed version" close={() => review()}>
            <PrimaryTest
              root="/demo"
              branch={preview.branch}
              shared={preview.reports}
              engine="Godot"
              close={() => review()}
              start={(run, cmd, program) => {
                window.started = { run, cmd, program };
                terminals.start(ws, {
                  id: crypto.randomUUID(),
                  root: "/demo",
                  preview: run,
                  program,
                  cmd,
                });
                review();
              }}
            />
          </Modal>
        )}
        {parent && chat && (
          <section className="discussionPane flexcol" style={{ width: 350 }}>
            <Discussion
              focusReply
              key={parent.id}
              ws={ws}
              chat={chat}
              parent={parent}
              close={() => select()}
            />
          </section>
        )}
      </div>
    </div>
  );
}
window.connectTeam = async (config) => {
  await ws.connect(config);
  root.render(<Fixture />);
};
const id = crypto.randomUUID();
window.sendQuestion = async (
  text = "The evening lighting is ready. Here is the new view from the kitchen.",
) => {
  return ws.client.publish(
    "message",
    {
      id: crypto.randomUUID(),
      title: "Dinner service",
      author: "Ali",
      role: "user",
      text,
      at: Date.now(),
      files: [],
      events: [],
    },
    { thread: id, branch: "lighting" },
  );
};

window.reportVersion = () =>
  ws.client.publish(
    "workspaces",
    [
      {
        branch: "lighting",
        title: "Evening lighting",
        head: "41fd6403ae129edcb65a7bd2a1316b5b7949184b",
      },
    ],
    { branch: "project" },
  );
window.calls = [];
mockIPC(
  (cmd, { service, op, args }) => {
    if (service === "pty") {
      if (op === "reservePreview" || op === "close" || op === "resize") return;
      if (op === "stop") return;
      if (op === "input") {
        window.input.push(args.data);
        if (window.mode === "failed input") throw Error("Input rejected");
        return new Promise((resolve) => (window.releaseInput = resolve));
      }
      if (op === "start") {
        if (window.mode === "failed start") throw Error("Command unavailable");
        if (window.mode) return { initial: "test app & exit" };
        if (!args.preview?.shared) throw Error("Expected shared preview");
        return new Promise((resolve) => {
          window.launch = async () => {
            await emit("pty", {
              id: args.id,
              data: Array.from(
                new TextEncoder().encode("private log sentinel"),
              ),
            });
            resolve({});
          };
        });
      }
      throw Error("Unexpected terminal request");
    }
    if (op === "cancelPreview") {
      if (args.id === window.pendingPreview) {
        window.cancelled = true;
        window.finishPreview();
        return true;
      }
      throw Error("Unknown request");
    }
    if (
      cmd !== "request" ||
      service !== "git" ||
      op !== "sharedPreview" ||
      args.branch !== "lighting"
    )
      throw Error("Unexpected native call");
    if (window.pending) {
      window.pendingPreview = args.id;
      void emit("clone-progress", {
        id: args.id,
        stage: "Downloading history",
        percent: 56,
      });
      void emit("clone-progress", {
        id: "another",
        stage: "Checking project files",
        percent: 98,
      });
      return new Promise((_, reject) => {
        window.finishPreview = () => reject("Download cancelled");
      });
    }
    window.calls.push(op);
    if (window.offline) throw Error("Cannot verify the pushed version");
    return {
      address: "https://git.example.test/kitchen/dinner.git",
      tracking: "refs/remotes/origin/lighting",
      local: {
        sha: "89ab3201955d42af6ceedd9d6f89d22f80041b25",
        title: "Adjust evening lights",
        date: "1780000000",
        projects: ["."],
        missing: 0,
        size: 0,
      },
    };
  },
  { shouldMockEvents: true },
);
