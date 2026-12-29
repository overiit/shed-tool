import React from "react";
import { createRoot } from "react-dom/client";
import { Modal } from "../src/ui";
import { set, del } from "idb-keyval";
window.draft = (dirty) =>
  dirty
    ? set('editor:["/work","dining room.tscn"]', {
        text: "draft",
        original: "day",
      })
    : del('editor:["/work","dining room.tscn"]');
import { SendRevision } from "../src/SendRevision";
import { sharedTrees } from "../src/SharedWorkspaces";

const app = createRoot(document.getElementById("root"));
import { mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
mockIPC((_, req) => window.request(req), { shouldMockEvents: true });
window.progress = (id, percent) =>
  emit("clone-progress", { id, stage: "Downloading history", percent });
let index = 0;
window.setup = (mode = "normal") => {
  const project = {
    id: "game",
    name: "Bistro",
    repo:
      mode === "different"
        ? "https://example.test/other.git"
        : "https://example.test/bistro.git",
  };
  const chat = {
    id: "chat",
    branch: "lighting",
    title: "Dining room",
    privateChat: mode === "private",
  };
  const ws = (window.ws = {
    client: {
      checkSignIn: async () => {
        if (window.rejected) throw Error("Team access denied");
        return { project };
      },
    },
    session: { project },
    jobs: new Map(),
    readyToCopy: mode !== "offline",
    p: {
      config: { projectId: project.id },
      messages: [
        {
          id: "1",
          thread: "chat",
          state: "done",
          sharedProject: "game",
          attachments: [],
          text: "Please test at dusk.",
        },
      ],
      entries: [],
    },
    isPrivate: () => chat.privateChat,
    peers: [],
    notify: (text) => (window.notice = text),
    edit: (row) => ws.p.entries.push({ ...row, sharedProject: project.id }),
  });
  window.posted = null;
  const key = ++index;
  const render = () =>
    app.render(
      <Modal title="Send to team" close={() => {}}>
        <SendRevision
          key={key}
          root="/work"
          branch={chat.branch}
          chat={chat}
          ws={ws}
          lock={() => {}}
          refresh={() => {}}
          changes={() => {}}
          connect={() => {}}
          done={() => {
            window.posted = ws.p.entries[0];
            window.discovered = sharedTrees(ws).has("lighting");
          }}
        />
      </Modal>,
    );
  window.online = (value) => {
    ws.readyToCopy = value;
    ws.session = value ? { project } : undefined;
    render();
  };
  if (mode === "offline") ws.session = undefined;
  render();
};
