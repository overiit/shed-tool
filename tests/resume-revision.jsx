import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { set, del } from "idb-keyval";
import { blank } from "../src/state";
import { SharedWorkspaces } from "../src/SharedWorkspaces";
import { SharedRevision } from "../src/SharedRevision";
import { Modal } from "../src/ui";

const app = createRoot(document.getElementById("root"));
window.__TAURI_INTERNALS__ = {
  invoke: (_, request) => window.request(request),
};
let count = 0;
const draft = 'editor:["/lighting","light.gd"]';
window.draft = (dirty) =>
  dirty ? set(draft, { text: "night", original: "day" }) : del(draft);

function Fixture({ sha, branch, chat }) {
  const [request, change] = useState();
  const [, render] = useState(0);
  const [p] = useState(() => {
    const p = blank();
    p.config = { projectId: "bistro", url: "http://127.0.0.1:4320" };
    const at = Date.now() - 60000;
    p.teamTrees = [
      {
        device: "laptop",
        nickname: "Robin",
        trees: [{ branch, title: "Dining room lighting", head: sha }],
        at,
      },
    ];
    const thread = chat ? "lighting" : undefined;
    const row = {
      id: "test",
      branch,
      type: "handoff",
      body: sha,
      title: "Dinner service",
      handoffNote: "Check the tables near the windows at sunset.",
      updated: at,
      sharedProject: "bistro",
      thread,
    };
    p.entries = [
      row,
      {
        ...row,
        updated: at - 1,
        id: "first",
        body: "0".repeat(40),
        handoffNote: "Old request",
      },
      ...[
        { deleted: true },
        { localOnly: true },
        { awaitingEcho: true },
        { sharedProject: "private" },
      ].map((props, i) => ({
        ...row,
        ...props,
        id: "ignored" + i,
        updated: at + 10,
        handoffNote: "Not shared",
      })),
    ];
    if (chat) {
      p.chats = [{ id: thread, branch, title: "Evening service" }];
      p.messages = [
        {},
        { privateChat: true },
        { sharedProject: "elsewhere" },
        { sharedProject: undefined },
        { attachments: [{ privateChat: true }] },
      ].map((m, i) => ({
        id: "message" + i,
        role: "user",
        author: "Robin",
        text: i ? "Private text" : "Try it with a table by the window.",
        branch,
        thread,
        sharedProject: "bistro",
        at,
        attachments: [],
        events: [],
        ...m,
      }));
    }
    return p;
  });
  const ws = {
    p,
    status: "Connected",
    peers: [],
    jobs: new Map(),
    waitingForMedia: () => chat === "missing",
    isPrivate: () => false,
    flush: async () => {},
  };
  window.removeHandoff = () => {
    p.entries[0].deleted = true;
    render((x) => x + 1);
  };
  return (
    <div className="desktop shell" style={{ display: "flex", height: "100vh" }}>
      <div
        className="work row grow"
        style={{ minWidth: 0, alignItems: "stretch" }}
      >
        <SharedWorkspaces
          selected={branch}
          local={[{ branch: "main" }]}
          replies={{ ws, select: () => {} }}
          ws={ws}
          follow={(e) => change({ row: { ...e }, project: "bistro" })}
          test={() => {}}
        />
        {request && (
          <Modal title="Open shared work" close={() => change()}>
            <SharedRevision
              ws={ws}
              request={request}
              root="/main"
              back={() => change()}
              open={async (path, thread) => {
                window.result = {
                  path,
                  thread,
                  copied: p.messages
                    .filter((m) => m.thread === thread)
                    .map((m) => m.text),
                };
                change();
              }}
            />
          </Modal>
        )}
      </div>
    </div>
  );
}
window.setup = (sha, chat = false) => {
  window.result = null;
  app.render(<Fixture key={++count} branch="lighting" sha={sha} chat={chat} />);
};
