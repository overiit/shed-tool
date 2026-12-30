import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { useGitStatus } from "../src/git-status";
import { GitActions } from "../src/Git";
const branch = "feature/oven#2",
  head = "b".repeat(40);
window.requests = [];
window.opened = [];
mockIPC((cmd, { service, op, args }) => {
  if (service === "assets" && op === "web")
    return window.opened.push(args.path);
  window.requests.push({ op, args });
  switch (op) {
    case "autoFetch":
      return;
    case "github":
      return args.remote === "upstream" ? "team/cook" : "studio/cook";
    case "prList":
      if (!window.signedIn) throw Error("GitHub CLI is not installed");
      return window.published
        ? [
            {
              number: 32,
              baseRefName: "main",
              headRefName: branch,
              title: "Improve the oven",
            },
          ]
        : [];
    case "prDraft":
      return {
        subjects: ["Set timer & serve", "Update kitchen UI"],
        summary: "2 files changed",
      };
    case "createPr":
      return { text: "Created" };
    default:
      throw Error(op);
  }
});
const repo = {
  root: "/cook",
  branch,
  head,
  upstream: "origin/" + (window.fork ? "kitchen/oven" : branch),
  remote: "origin",
  changes: [],
  ahead: 0,
  behind: 0,
  worktrees: [{ path: "/cook", head, branch }],
  branches: [
    { name: "main", head, primary: true, remote: false },
    ...(window.fork ? [{ name: "upstream/main", head, remote: true }] : []),
    { name: branch, head, remote: false },
  ],
  stashes: [],
};
function Toolbar() {
  const refresh = () => {};
  const { pulls, fetchNow } = useGitStatus(
    repo,
    repo.worktrees,
    refresh,
    async () => {},
  );
  return (
    <GitActions
      pulls={pulls}
      fetchNow={fetchNow}
      activity={(label) => {
        window.activity = label;
      }}
      repo={repo}
      workspaceTitle="Improve the oven"
      refresh={refresh}
      notify={() => {}}
    />
  );
}
createRoot(document.getElementById("root")).render(<Toolbar />);
