import { createRoot } from "react-dom/client";
import { Modal } from "../src/ui";
import { Runner } from "../src/Runner";
import { newChat } from "../src/state";
window.connect = (config) => {
  const ws = {
    session: { owner: true },
    p: { entries: [] },
    client: { config, keys: async () => [] },
    jobs: new Map(),
    targets: new Map(),
  };
  const root = createRoot(document.getElementById("root"));
  const render = () =>
    root.render(
      <Modal title="Runners" close={() => {}}>
        <Runner
          ws={ws}
          chat={newChat("main")}
          root="/project"
          launch={() => {
            throw Error("Unexpected native launch");
          }}
        />
      </Modal>,
    );
  render();
  window.markBusy = () => {
    ws.jobs.set("/project", {});
    render();
  };
};
