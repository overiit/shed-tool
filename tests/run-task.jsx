import { createRoot } from "react-dom/client";
import { RunReport } from "../src/RunReport";
import { Modal } from "../src/ui";
import { blank, addChat } from "../src/state";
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
  ws.save = () => {};
  if (mode !== "local") {
    const config = {
      projectId: "kitchen",
      url: "https://team.invalid",
      nickname: "Sam",
      key: "",
    };
    project.config = config;
    ws.client = {
      config,
      profile: { nickname: "Sam" },
      publish: async (...data) => {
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
  root.render(
    <main className="shell desktop">
      <Modal title="Review run report" close={close}>
        <RunReport
          initial={run.id}
          runs={[run]}
          chat={chat}
          shared={!!project.config && !chat.privateChat}
          attach={(file) => files.push(file)}
          projectTitle="Demo kitchen"
          close={close}
        />
      </Modal>
    </main>,
  );
};
