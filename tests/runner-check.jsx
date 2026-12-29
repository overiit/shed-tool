import { createRoot } from "react-dom/client";
import { Runner } from "../src/Runner";
import { Modal } from "../src/ui";
import { newChat } from "../src/state";
const root = createRoot(document.getElementById("root"));
window.__TAURI_INTERNALS__ = {
  invoke: async (_, { op, args }) => {
    if (op !== "runnerSnapshot" || !args.review)
      throw Error("unexpected operation");
    return {
      head: "d88489f2302f5af592cd52a13388913f804ef3ef",
      tree: "2".repeat(40),
      changes: [{ status: "M", path: "levels/kitchen.tscn" }],
    };
  },
};
window.setup = (config) => {
  const ws = {
    session: { owner: true },
    p: { entries: [] },
    jobs: new Map(),
    targets: new Map(),
    client: { config, keys: async () => [] },
    send: () => {
      throw Error("unexpected submission");
    },
  };
  window.switchAccount = () => {
    ws.client = { ...ws.client };
  };
  root.render(
    <Modal title="Runners" close={() => {}}>
      <Runner
        ws={ws}
        chat={newChat("lighting")}
        root="/studio"
        projectRoot="/studio"
        launch={() => {
          throw Error("unexpected launch");
        }}
      />
    </Modal>,
  );
};
