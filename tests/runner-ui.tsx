import { createRoot } from "react-dom/client";
import { Runner } from "../src/Runner";
import { newChat } from "../src/state";
import type { Workspace } from "../src/session";
import type { Device } from "../sync/runner-api";
const ws = {
  client: { config: { url: location.origin, key: "fixture" } },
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
createRoot(document.getElementById("root")!).render(
  <Runner
    ws={ws as unknown as Workspace}
    chat={newChat("topic")}
    root="/topic"
    projectRoot="/main"
    launch={(args) => (document.body.dataset.args = JSON.stringify(args))}
  />,
);
