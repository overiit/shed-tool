import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Workspace } from "../src/session";
import { blank } from "../src/state";
import { SyncStatus } from "../src/SyncStatus";

const project = blank();
const ws = new Workspace("kitchen", project, () => {}, console.warn);
function Fixture() {
  const [, draw] = useState(0);
  ws.render = () => draw((n) => n + 1);
  return (
    <div className="shell desktop">
      <aside>
        <SyncStatus
          ws={ws}
          panel={() => {}}
          go={(page, id) => (window.target = [page, id])}
        />
      </aside>
    </div>
  );
}
window.connectTeam = async (config) => {
  await ws.connect(config);
  createRoot(document.getElementById("root")).render(<Fixture />);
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
  const { load } = await import("../src/state");
  const p = await load(ws.id);
  return { entries: p.entries, backup: p.beforeReview };
};
