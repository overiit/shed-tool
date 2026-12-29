import {
  mockIPC,
  mockWindows,
  mockConvertFileSrc,
} from "@tauri-apps/api/mocks";
const root = "/studio/kitchen";
const branch = "main";
const head = "b".repeat(40);
localStorage.setItem("shed.mode", "personal");
localStorage.setItem("autoUpdates", "off");
localStorage.setItem("setup." + root, "done");
if (!window.firstRun) {
  localStorage.setItem("last", root);
  localStorage.setItem("projects", JSON.stringify([root]));
}
window.isTauri = true;
mockWindows("main");
mockConvertFileSrc();
mockIPC(
  (cmd, data) => {
    if (cmd === "plugin:dialog|open" && window.picker) return window.picker();
    if (cmd.startsWith("plugin:")) return;
    const { service, op } = data;
    if (
      window.branchFixture &&
      (service === "git" || (service === "agent" && op === "title"))
    )
      return window.branchFixture(data);
    switch (service + "/" + op) {
      case "assets/index":
        return ["README.md"];
      case "host/status":
        return null;
      case "agent/recover":
        return true;
      case "git/status":
      case "git/open":
        if (window.failOpen && op === "open") {
          delete window.failOpen;
          throw Error("Folder unavailable");
        }
        return {
          root,
          branch,
          head,
          upstream: "origin/main",
          remote: "origin",
          ahead: 0,
          behind: 0,
          changes: [],
          worktrees: [{ path: root, branch, head, bare: false, locked: false }],
          branches: [{ name: branch, head, remote: false, primary: true }],
          operation: null,
          checkpoints: [],
          stashes: [],
        };
      case "git/download":
        if (window.download) return window.download(data.root);
        throw Error("Unexpected download");
      case "git/cloneFolder":
        if (window.suggest) return window.suggest(data.args.name);
        return "/home/robin/Projects/" + data.args.name;
      case "git/cloneSpace":
        return 17179869184;
      case "git/github":
        return null;
      case "git/remoteUrl":
        if (window.queryRemote) return window.queryRemote(data.root);
        return window.ssh
          ? "ssh://git@example.org/studio/kitchen.git"
          : "https://example.org/studio/kitchen.git";
      default:
        (window.unknown ??= []).push(service + "/" + op);
        throw Error("Unexpected request " + service + "/" + op);
    }
  },
  { shouldMockEvents: true },
);
async function start() {
  if (window.oldOffline) {
    const { load, store } = await import("../src/state");
    const project = await load(root);
    project.previousLink = { url: "http://127.0.0.1:4320" };
    await store(root, project);
  }
  await import("../src/main");
}
void start();
