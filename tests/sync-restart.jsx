import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Workspace } from "../src/session";
import { blank, load } from "../src/state";
import { Team } from "../src/Team";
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
      <section style={{ width: 540, overflow: "auto" }}>
        <Team
          workspace={ws}
          config={project.config}
          client={ws.client}
          session={ws.session}
          status={ws.status}
          peers={ws.peers}
          notify={() => {}}
        />
      </section>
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
window.entries = () => project.entries;
window.restart = async () => {
  ws.stopSync();
  await ws.flush(true);
  project = await load(ws.id);
  ws = workspace();
  await window.connectTeam(project.config);
};
window.ready = () => ws.status === "Connected";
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
window.editLocal = async (id, change) => {
  const draft = ws.entryDraft(project.entries.find((r) => r.id === id));
  ws.edit({ ...draft, ...change });
  await ws.pending;
};
