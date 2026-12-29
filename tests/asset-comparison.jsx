import { createRoot } from "react-dom/client";
import { Compare } from "../src/Compare";
import { Inspector } from "../src/catalog";
import { EditorOpen } from "../src/code";
import { Modal } from "../src/ui";

const root = createRoot(document.getElementById("root"));
const repo = {
  root: "/local",
  head: "b257dd16",
  changes: [],
  branch: "table-lighting",
  branches: [{ name: "production" }],
};
window.compareAsset = ({ path, before, after, references }) => {
  window.calls = [];
  window.__TAURI_INTERNALS__ = {
    invoke: async (_, { service, op, args }) => {
      window.calls.push({ service, op, args });
      if (op === "history") return [];
      if (service === "assets" && op === "related" && args.path === path) {
        if (
          !references ||
          (references.failOnce &&
            window.calls.filter((c) => c.op === "related").length === 1)
        )
          throw Error("Unable to read project files.");
        return {
          uses: [],
          licenses: [],
          scanned: 826,
          limited: false,
          ...references,
        };
      }
      if (op !== "file" || !args.lfs) throw Error("Unexpected request");
      const data = args.rev === "HEAD" ? before : after;
      return { data, size: atob(data).length };
    },
  };
  window.showInspector = () =>
    root.render(
      <Inspector
        repo={repo}
        item={{ source: path }}
        ws={{ p: { entries: [] } }}
        show={(file) => (window.shown = file)}
      />,
    );
  window.renderHead = (head = repo.head) =>
    root.render(
      <main className="shell desktop">
        <EditorOpen.Provider value={(file) => (window.opened = file)}>
          <Modal wide title="Compare versions" close={() => root.render(null)}>
            <Compare
              key={path}
              repo={{ ...repo, head }}
              path={path}
              attach={(item) => {
                window.attached = item;
              }}
            />
          </Modal>
        </EditorOpen.Provider>
      </main>,
    );
  window.renderHead();
};
