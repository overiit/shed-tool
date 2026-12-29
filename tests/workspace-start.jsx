import { createRoot } from "react-dom/client";
import { useState } from "react";
import {
  WorkspaceStart,
  workspaceSource,
  sourceChanged,
  createWorkspace,
} from "../src/WorkspaceStart";
import { Composer } from "../src/chat";
import { taskAttachment } from "../src/files";
import { blank, newChat } from "../src/state";
import { Workspace } from "../src/session";
const head = "ed9a175f" + "1".repeat(32);
const other = "61a2b050" + "2".repeat(32);
const main = { name: "main", primary: true, head };
const branch = "evening-lighting";
const feature = { name: branch, head: other };
window.__TAURI_INTERNALS__ = {
  invoke: async (_, { service, op, args }) => {
    if (service === "git" && op === "status") return window.fresh;
    if (service === "git" && op === "worktree") return args;
    throw Error("Unexpected operation " + op);
  },
};
const workspace = new Workspace("/studio", blank(), () => {}, console.warn);
const work = newChat(branch);
const initial = {
  root: "/studio",
  branch,
  head: other,
  remote: "origin",
  branches: [main, feature, { name: "origin/main", head, remote: true }],
  worktrees: [{ branch, head: other, path: "/studio" }],
  changes: [{ path: "dining-room.tscn" }, { path: "menu.gd" }],
};
const task = taskAttachment({
  id: "lighting",
  title: "Evening lighting",
  body: "Check the entrance in the evening.",
});
function Fixture() {
  const [repo, setRepo] = useState(initial);
  const [manual, setBase] = useState("");
  const [named, setNamed] = useState(false);
  const [, draw] = useState(0);
  const refresh = () => draw((n) => n + 1);
  window.change = (next) => setRepo({ ...initial, ...next });
  window.task = () => {
    work.attachments = [task];
    refresh();
  };
  const source = workspaceSource(repo, manual);
  window.start = async (next) => {
    window.fresh = { ...repo, ...next };
    return await createWorkspace(repo, manual, "lighting", () => true);
  };
  window.stale = (next) => sourceChanged(repo, { ...repo, ...next }, manual);
  const create = (empty = false) =>
    (window.created = { empty, base: source.base, manual, named });
  return (
    <main
      className="shell desktop"
      style={{ display: "flex", height: "100vh" }}
    >
      <WorkspaceStart
        repo={repo}
        source={source}
        work={work}
        setBase={setBase}
        named={named}
        setNamed={setNamed}
        creating={false}
        create={create}
        review={() => (window.reviewed = true)}
      >
        <Composer
          chat={work}
          branch={source.base}
          root={repo.root}
          start
          ws={workspace}
          send={() => create()}
          preview={() => {}}
          refresh={refresh}
          placeholder="Describe the change or attach references..."
        />
      </WorkspaceStart>
    </main>
  );
}
createRoot(document.getElementById("root")).render(<Fixture />);
