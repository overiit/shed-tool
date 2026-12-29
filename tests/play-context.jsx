import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Feed } from "../src/chat";
import { useCurrentVersion } from "../src/PlayCurrent";
import { GodotSetup, useGameCheck } from "../src/GodotSetup";
import { Modal } from "../src/ui";
import { assignShortcut, forgetShortcuts } from "../src/play-shortcuts";
import { blank, newChat } from "../src/state";

const app = createRoot(document.getElementById("root"));
const id = "restaurant",
  root = "/kitchen",
  branch = "lighting";
const items = [
  { id: "run", type: "action", title: "Start desktop", body: "bun dev" },
  {
    id: "prepare",
    type: "action",
    title: "Compile scripts",
    body: "dotnet build",
  },
  {
    id: "build",
    type: "action",
    title: "Package release",
    body: "bun run package",
  },
  { id: "test", type: "action", title: "Game checks", body: "bun test" },
];
const p = blank();
const ws = { p, jobs: new Map(), canRecover: () => false, save: () => {} };
const chat = newChat(branch);
p.chats = [chat];
function reply(text, role = "assistant") {
  return {
    id: crypto.randomUUID(),
    thread: chat.id,
    branch,
    at: Date.now(),
    role,
    author: role === "assistant" ? "Codex" : "Robin",
    text,
    state: "done",
    attachments: [],
    events: [],
  };
}
const sequence = [
  reply("Warm up the dining room lighting.", "user"),
  reply("I adjusted the lights near the windows."),
  reply("Can you turn on the table lamps just before sunset?", "user"),
  reply(
    "The lamps turn on at dusk. Try the table by the window before and after sunset.",
  ),
];
const record = (...args) => window.calls.push(args);
const paths = ["game/project.godot", "game/menu.gd"];
let key = 0;
function Fixture({ start }) {
  const [state, update] = useState(start);
  const [dialog, show] = useState(false);
  const [chosen, select] = useState("");
  const {
    tabs = [],
    preview,
    software,
    head = "ffbcda01",
    changed = 3,
    engine = "/godot",
    folder = "game",
    empty = false,
  } = state;
  p.messages = empty ? [] : sequence;
  window.update = (patch) => update((s) => ({ ...s, ...patch }));
  const launch = (mode, path) => record(mode, path);
  const game = useGameCheck(
    root,
    !software && state.inspect ? folder : undefined,
    paths,
    dialog,
    tabs,
  );
  const primary =
    preview?.exit == null && preview
      ? "Show primary test"
      : "Test primary version";
  const props = {
    project: id,
    root,
    branch,
    items,
    tabs,
    preview,
    engine,
    godot: software ? undefined : folder,
    ready: !state.inspect || !!(chosen || game.detected?.path),
    help: game.issue?.label,
    primaryLabel: primary,
    version: { head, changed },
    launch,
    setup: (k) => record("setup", k),
    review: (e) => record("review", e.id),
    terminal: (cmd, _, name, shortcut) => {
      record("terminal", cmd, shortcut);
      const tab = { cmd, name, shortcut, id: shortcut, root };
      update((s) => ({ ...s, tabs: [...(s.tabs || []), tab] }));
      return tab.id;
    },
    notify: (text) => record("notice", text),
    activate: (id) => record("log", id),
    stop: (tab) => record("stop", tab.id),
    more: () => (state.inspect ? show(true) : record("more")),
  };
  const play = useCurrentVersion(props);
  return (
    <div className="desktop shell flexcol" style={{ height: "100vh" }}>
      <header className="top row">
        <strong className="grow">Dinner service</strong>
        {play.toolbar}
      </header>
      {dialog && (
        <Modal title="Project actions" close={() => show(false)}>
          <div className="actionLibrary">
            <small>{branch} / kitchen</small>
            <GodotSetup
              root={root}
              folder={folder}
              engine={chosen}
              setEngine={select}
              game={game}
              open={(path) => record("file", path)}
              launch={launch}
            />
            <h4>Open and run</h4>
            <div className="actionGrid">{props.ready && play.button}</div>
          </div>
        </Modal>
      )}
      <section className="conversation channel flexcol grow">
        <Feed
          ws={ws}
          chat={chat}
          root={root}
          currentVersion={play.inline}
          runningVersion={play.running}
        />
      </section>
    </div>
  );
}
window.setup = (start = {}) => {
  window.calls = [];
  forgetShortcuts(id, root);
  for (const slot of start.shortcuts || [])
    assignShortcut(
      root,
      id,
      items.find((i) => i.id === slot),
      slot,
    );
  app.render(<Fixture key={++key} start={start} />);
};
