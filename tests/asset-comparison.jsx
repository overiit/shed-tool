import { createRoot } from "react-dom/client";
import { Compare } from "../src/Compare";
import { Modal } from "../src/ui";

const root = createRoot(document.getElementById("root"));
const repo = {
  root: "/local",
  head: "b257dd16",
  changes: [],
  branch: "table-lighting",
  branches: [],
};
window.compareAsset = ({ path, before, after }) => {
  window.calls = [];
  window.__TAURI_INTERNALS__ = {
    invoke: async (_, { service, op, args }) => {
      window.calls.push({ service, op, args });
      if (op === "history") return [];
      if (op !== "file" || !args.lfs) throw Error("Unexpected request");
      const data = args.rev ? before : after;
      return { data, size: atob(data).length };
    },
  };
  root.render(
    <main className="shell desktop">
      <Modal wide title="Compare versions" close={() => root.render(null)}>
        <Compare
          key={path}
          repo={repo}
          path={path}
          attach={(item) => {
            window.attached = item;
          }}
        />
      </Modal>
    </main>,
  );
};
