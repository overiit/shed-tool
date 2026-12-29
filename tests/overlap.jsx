import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Workspace } from "../src/session";
import { blank, load } from "../src/state";
import { SyncStatus } from "../src/SyncStatus";
import { localFile } from "../src/files";
import { SyncClient } from "../sync/client";
import { Outbox } from "../sync/outbox";

let project = blank();
const workspace = () =>
  new Workspace("kitchen", project, () => {}, console.warn);
let ws = workspace();
const root = createRoot(document.getElementById("root"));
function Fixture() {
  const [, draw] = useState(0);
  ws.render = () => draw((n) => n + 1);
  return (
    <div className="shell desktop">
      <aside className="flexcol">
        <div className="navFoot">
          <SyncStatus
            ws={ws}
            panel={() => {}}
            go={(page, id) => (window.target = [page, id])}
          />
        </div>
      </aside>
    </div>
  );
}
window.connectTeam = async (config) => {
  await ws.connect(config);
  root.render(<Fixture />);
};
window.editTask = (input) =>
  ws.client.publish(
    "entry",
    {
      type: "task",
      stage: "Review",
      title: "Test evening lighting",
      body: "Check the restaurant at sunset.",
      updated: Date.now(),
      files: [],
      ...input,
    },
    { branch: "project" },
  );
window.pauseSync = () => {
  ws.status = "Offline";
  ws.render();
};
window.resumeSync = () => {
  ws.status = "Connected";
  ws.render();
};
window.entries = () => project.entries;
window.failSave = () => {
  const flush = ws.flush;
  ws.flush = () => {
    ws.flush = flush;
    return Promise.reject(Error("Storage unavailable"));
  };
};
window.restore = async () => {
  await ws.flush(true);

  const p = await load(ws.id);
  return { entries: p.entries, backup: p.beforeReview };
};

window.restart = async () => {
  ws.stopSync();
  await ws.flush(true);
  project = await load(ws.id);
  ws = workspace();
  await window.connectTeam(project.config);
};
window.ready = () => ws.readyToCopy;
window.pending = () => ws.client.pending();
window.queueFor = (name) => new Outbox(name);
window.pauseClient = () => ws.stopSync();
window.probeQueue = async (config) => {
  const other = new SyncClient(config);
  try {
    await other.start();
    return await other.pending();
  } finally {
    other.stop();
  }
};
window.addFile = async (id, name, byte) => {
  const file = new File([new Uint8Array(1024 * 1024).fill(byte)], name);
  await window.editLocal(id, { attachments: [localFile(file)] });
};
window.unlink = () => ws.disconnect();
window.holdEcho = () => {
  const receive = ws.receive.bind(ws);
  const wait = new Promise((resolve) => (window.releaseEcho = resolve));
  ws.receive = async (...args) => {
    await wait;
    return receive(...args);
  };
};
window.delayBackup = () => {
  const flush = ws.flush;
  ws.flush = async (strict) => {
    if (!strict) return flush(strict);
    ws.flush = flush;
    await flush(true);
    await new Promise((resolve) => (window.releaseBackup = resolve));
  };
};
window.rememberDraft = (id) =>
  (window.draft = ws.entryDraft(project.entries.find((r) => r.id === id)));
window.editLocal = async (id, change) => {
  const draft = id
    ? ws.entryDraft(project.entries.find((r) => r.id === id))
    : window.draft;
  ws.edit({ ...draft, ...change });
  await ws.pending;
};
