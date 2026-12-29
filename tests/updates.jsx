import { useEffect } from "react";
import { useTerminalPool, stopTerminal } from "../src/terminal";
import { Workspace } from "../src/session";
import { blank } from "../src/state";
import { Preferences } from "../src/Preferences";
import { createRoot } from "react-dom/client";
import { Updates, Installing, useUpdates } from "../src/Updates";
let abort;
window.calls = [];
window.touched = [];
window.server = null;
const ids = new Set();
window.orphan = () => ids.add("orphan");
const kitchen = new Workspace(
  "kitchen",
  blank(),
  () => {},
  () => {},
);
const menu = new Workspace(
  "menu",
  blank(),
  () => {},
  () => {},
);
menu.p.chats.push({ id: "art", title: "Refine the menu" });
function job(id) {
  const turn = {
    message: { id, author: "Codex", thread: "art", branch: "colors" },
    preparation: new AbortController(),
    started: id === "late",
    complete:
      id === "second"
        ? new Promise((ok) => (window.finishStop = ok))
        : Promise.resolve(),
  };
  turn.preparation.signal.addEventListener("abort", () => {
    window.touched.push(id);
    if (!turn.started) menu.jobs.delete("colors");
  });
  menu.jobs.set("colors", turn);
}
window.replaceJob = () => job("second");
if (window.active) {
  job("first");
  window.server = { url: "http://localhost:4320" };
}

window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
window.__TAURI_INTERNALS__ = {
  transformCallback: () => 0,
  unregisterCallback: () => {},
  invoke: async (cmd, data) => {
    if (cmd !== "request") return 1;
    if (data.service === "agent" && data.op === "cancel") {
      const job = menu.jobs.get("colors");
      if (window.rejectStop) throw Error("Agent cancellation failed");
      if (job?.message.id === data.args.id) menu.jobs.delete("colors");
      return { cancelled: true };
    }
    if (data.service === "host") {
      if (window.hostError) throw Error("Host status unavailable");
      return window.server;
    }
    if (data.service === "pty") {
      switch (data.op) {
        case "active":
          if (window.checkError) throw Error("Cannot check terminals");
          return [...ids];
        case "start":
          if (data.args.id !== "stale") ids.add(data.args.id);
          return {};
        case "stop":
          if (window.stopError) throw Error("Cannot stop terminal");
          window.touched.push(data.args.id);
          ids.delete(data.args.id);
          return;
        case "close":
          ids.delete(data.args.id);
          return;
      }
    }
    window.calls.push(data.op);
    if (data.op === "check")
      return { available: true, version: "2.4.0", size: 2048 };
    if (data.op === "download" && window.pause)
      await new Promise((ok, no) => (abort = no));
    if (data.op === "cancel") abort(Error("Cancelled"));
    if (data.op === "install") throw Error("Installer test");
  },
};
function App() {
  const state = useUpdates();
  const terms = useTerminalPool();
  useEffect(() => {
    if (!window.active) return;
    terms.start(kitchen, {
      id: "stale",
      name: "Finished build",
      root: "kitchen/main",
    });
    terms.start(menu, {
      id: "editor",
      name: "Godot",
      program: { name: "editor", args: [] },
      root: "menu/title",
    });
    terms.start(kitchen, { id: "shell", root: "kitchen/test" });
  }, []);
  window.tabs = () => terms.tabs.map((t) => [t.id, t.unknownExit]);
  const scope = {
    tabs: () => terms.tabs,
    projects: () => [kitchen, menu],
    exited: terms.exited,
    stop: stopTerminal,
    host: () => {
      window.server = null;
      window.touched.push("host");
    },
  };
  return (
    <>
      <div
        className="surfaceDialog"
        style={{ width: "min(880px, 98vw)", margin: "24px auto" }}
      >
        <Preferences page="Updates" select={() => {}}>
          <Updates
            scope={scope}
            state={state}
            prepare={async () => {
              window.calls.push("flush");
              if (window.late) {
                window.late = false;
                job("late");
              }
              if (window.block && window.calls.at(-2) === "download")
                throw Error("Job started");
            }}
          />
        </Preferences>
      </div>
      {terms.hosts}
      <Installing state={state} />
    </>
  );
}
createRoot(document.body).render(<App />);
