import { createRoot } from "react-dom/client";
import { WorkspaceList } from "../src/WorkspaceList";
const trees = ["main", "dusk", "night"].map((branch) => ({
  branch,
  path: "/" + branch,
}));
const chats = [
  {
    id: "1",
    branch: "night",
    title: "Night service",
    attachments: [],
    manualTitle: true,
  },
  {
    id: "2",
    branch: "dusk",
    title: "New chat",
    draft: "unshared",
    attachments: [],
    closed: true,
  },
];
window.selected = [];
const open = (...args) => window.selected.push(args);
createRoot(document.getElementById("root")).render(
  <div className="shell">
    <aside>
      <WorkspaceList
        ws={{ jobs: new Map(), p: { chats } }}
        home={trees[0]}
        active="/main"
        trees={trees}
        remote={[]}
        thread=""
        title={(tree) => tree.branch}
        actions={() => []}
        previous={
          <button onClick={() => open("/dusk")} title="Previous workspace">
            Previous
          </button>
        }
        open={open}
      />
    </aside>
  </div>,
);
