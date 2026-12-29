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
  const render = (privateChat) =>
    root.render(
      <Modal title="Runners" close={() => {}}>
        <Runner
          ws={ws}
          chat={{ ...newChat("main"), privateChat }}
          root="/project"
          initialCommand="Build"
          launch={() => {
            throw Error("Unexpected native launch");
          }}
        />
      </Modal>,
    );
  render(false);
  window.makePrivate = () => render(true);
};
