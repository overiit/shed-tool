import { copyMessages } from "../src/SharedRevision";
import { createRoot } from "react-dom/client";
import { Runner } from "../src/Runner";
import { Modal } from "../src/ui";
import { blank, newChat, store, load } from "../src/state";
const root = createRoot(document.getElementById("root"));
const id = "settings-fixture";
const branch = "evening-lighting";
const config = { url: location.origin, key: "fixture", projectId: "studio" };
const origin = { url: config.url, keyId: "owner", project: "studio" };
const head = "6a974ec912e0" + "a".repeat(28);
const tree = "2".repeat(40);
const source = { head, tree, count: 2 };
const chat = newChat(branch);
const privateChat = { ...newChat(branch), privateChat: true };
const prior = { ...newChat(branch), closed: true };
const retry = {
  role: "assistant",
  usageSource: "runner",
  thread: prior.id,
  branch,
  id: "failure",
  at: Date.now() - 830000,
  state: "failed",
  author: "Studio PC",
  text: "Export failed",
  events: [
    {
      type: "error",
      text: "Windows export template missing",
      status: "failed",
      detail: "Install the export templates before trying again.",
    },
  ],
  attachments: [],
  remoteAction: {
    origin,
    source,
    name: "Export Windows",
    device: "Studio PC",
    platform: "win32",
    stage: "running",
    zip: true,
  },
};
const complete = {
  ...retry,
  id: "completed",
  at: retry.at - 240000,
  state: "done",
  text: "Finished",
  events: [{ type: "tool", text: "Archive verified" }],
  remoteAction: {
    ...retry.remoteAction,
    name: "Package Linux",
    device: "Build laptop",
    platform: "linux",
    artifact: origin,
    stage: "finishing",
  },
};
const hidden = [
  { thread: privateChat.id },
  { privateChat: true },
  { usageSource: "shared" },
  { thread: "gone" },
  { branch: "other" },
  {
    remoteAction: {
      ...complete.remoteAction,
      origin: { ...origin, keyId: "other" },
    },
  },
];
window.calls = [];
window.__TAURI_INTERNALS__ = {
  invoke: async (_, params) => {
    window.calls.push(params);
    if (window.mode === "large")
      throw Error("Runner patches are limited to 24 MiB encoded. do-not-share");
    if (
      params.op !== "runnerSnapshot" ||
      !params.args.review ||
      window.mode === "error"
    )
      throw Error("unavailable");
    return {
      head: window.mode === "commit" ? "f".repeat(40) : head,
      tree: window.mode === "files" ? "b".repeat(40) : tree,
      changes: [{ path: "do-not-share.txt" }],
    };
  },
};
window.setup = async () => {
  const p = blank();
  p.chats = [chat, privateChat, prior];
  p.messages = [
    complete,
    retry,
    ...hidden.map((v, i) => ({
      ...complete,
      at: Date.now(),
      id: "hidden-" + i,
      ...v,
    })),
  ];
  await store(id, p);
  return copyMessages(
    [
      { ...complete, runnerOrigin: origin, checkpoint: "private-checkpoint" },
      { ...retry, privateChat: true },
    ],
    "copy",
    "review",
  );
};
window.show = async (key = "owner", priv = false) => {
  const project = await load(id);
  const ws = {
    p: project,
    session: { keyId: key },
    jobs: new Map(),
    targets: new Map(),
    client: { config },
  };
  const render = () =>
    root.render(
      <Modal title="Runners" close={() => {}}>
        <Runner
          key={key + priv}
          ws={ws}
          chat={priv ? privateChat : chat}
          root="/studio"
          openResult={(row) => (window.selected = row.id)}
        />
      </Modal>,
    );
  render();
  window.finish = () => {
    project.messages.push({ ...retry, id: "newer", at: Date.now() });
    render();
  };
};
