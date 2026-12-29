import { createRoot } from "react-dom/client";
import { RunReport } from "../src/RunReport";
import { Modal } from "../src/ui";
import { blank, addChat, load } from "../src/state";
import { Workspace } from "../src/session";
const root = createRoot(document.getElementById("root"));
window.openReport = (mode) => {
  const project = blank();
  const chat = addChat(project, "evening-lights");
  chat.title = "Dining room";
  chat.draft = "Keep my chat draft";
  chat.privateChat = mode === "private";
  const sent = [];
  const files = [];
  const ws = new Workspace(
    "/demo",
    project,
    () => {},
    () => {},
  );
  const write = ws.flush;
  if (mode === "disk")
    ws.flush = async (...args) => {
      ws.flush = write;
      throw Error("disk full");
    };
  if (mode === "decline") {
    const edit = ws.edit;
    ws.edit = () => {
      ws.edit = edit;
      return false;
    };
  }
  window.reloadTasks = async () => {
    await ws.pending;
    await ws.flush(true);
    return (await load(ws.id)).entries;
  };
  window.echo = async () => {
    await ws.pending;
    const [kind, payload, location] = sent[0];
    const event = JSON.parse(
      JSON.stringify({
        ...location,
        id: "event-1",
        keyId: "owner",
        deviceId: "owner",
        nickname: "Sam",
        seq: 1,
        kind,
        payload,
        created: Date.now(),
      }),
    );
    await ws.receive(ws.client, [event, event]);
    return window.reloadTasks();
  };
  ws.save = () => render();
  if (mode !== "local") {
    const config = {
      projectId: "kitchen",
      url: "https://team.invalid",
      nickname: "Sam",
      key: "",
      deviceId: "owner",
    };
    project.config = config;
    if (mode !== "offline")
      ws.client = {
        config,
        profile: { nickname: "Sam", deviceId: "owner" },
        publish: async (...data) => {
          if (mode === "reject") throw Error("offline");
          sent.push(data);
          return "event-1";
        },
      };
  }
  const run = {
    id: "sensitive-run-id",
    project: ws,
    root: "/demo",
    name: "Test the dining room",
    cmd: "do-not-share",
    exit: 1,
    shortcut: "test",
    finished: Date.UTC(2026, 1, 6, 12, 25),
    report: {
      branch: "evening-lights",
      revision: "92fbb829d9b2" + "1".repeat(28),
      changed: 2,
      started: Date.UTC(2026, 1, 6, 12, 24),
      privateThread: chat.privateChat ? chat.id : undefined,
      read: () => "do-not-share-output",
    },
  };
  window.fixture = { project, sent, files, chat };
  const close = () => root.render(null);
  const render = () =>
    root.render(
      <main key={mode} className="shell desktop">
        <Modal title="Review run report" close={close}>
          <RunReport
            initial={run.id}
            runs={run.finished && run.report ? [run] : []}
            chat={chat}
            shared={!!project.config && !chat.privateChat}
            attach={(file) => files.push(file)}
            projectTitle="Demo kitchen"
            close={close}
          />
        </Modal>
      </main>,
    );

  window.invalidate = (field) => {
    delete run[field];
    render();
  };
  render();
};
