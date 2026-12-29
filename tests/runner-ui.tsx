import { createRoot } from "react-dom/client";
import { Modal } from "../src/ui";
import { Runner } from "../src/Runner";
import { newChat } from "../src/state";
import type { Workspace } from "../src/session";
import type { Device } from "../sync/runner-api";
const ws = {
  session: { owner: true },
  p: {
    entries: [
      {
        id: "build",
        type: "action",
        title: "Build Windows",
        body: "./scripts/export.ps1 windows",
      },
    ],
  },
  client: {
    keys: async () => [],
    config: { url: location.origin, key: "fixture" },
  },
  jobs: new Map(),
  targets: new Map([["/topic", { id: "mac", actions: [] }]]),
  send: async (
    _root: string,
    _chat: unknown,
    _continuing: boolean,
    action: string,
    device: Device,
  ) => {
    if (!device?.actions.includes(action)) throw Error("Stale device");
    document.body.dataset.sent = action;
  },
};
const root = createRoot(document.getElementById("root")!);
const render = (mode: string) =>
  root.render(
    <Modal title="Runners" close={() => {}}>
      <Runner
        ws={ws as unknown as Workspace}
        chat={{
          ...newChat("restaurant-lighting"),
          privateChat: mode === "private",
          investigation: mode === "research" ? { concepts: false } : undefined,
        }}
        root="/topic"
        projectRoot="/main"
        launch={(args) => (document.body.dataset.args = JSON.stringify(args))}
      />
    </Modal>,
  );
Object.assign(window, { changeChat: render });
render("team");
