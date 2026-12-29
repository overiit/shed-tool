import { saveDiscovered } from "../src/project-profile";
import { blank } from "../src/state";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Modal } from "../src/ui";
import { ProjectSetup, ScriptReview } from "../src/Preferences";
import { ChooseShortcut } from "../src/PlayCurrent";
window.calls = [];
window.scripts = {
  start: "bun run build && cargo run --manifest-path src-tauri/Cargo.toml",
  build: "bun tools/build.ts",
  check: "tsc && cargo check --manifest-path src-tauri/Cargo.toml",
  preverify: "bun tools/inspect.ts",
  verify: "bun tools/verify.ts",
  deploy: "publish",
};
const project = blank();
window.saved = project.entries;
window.__TAURI_INTERNALS__ = {
  invoke: async (op, payload) => {
    window.calls.push({ op, payload });
    if (
      payload.service !== "assets" ||
      payload.op !== "readText" ||
      payload.args.path !== "package.json"
    )
      throw Error("Unexpected request");
    if (window.delay)
      await new Promise((resolve) => (window.release = resolve));
    if (window.failRead) throw Error("Read temporarily unavailable");
    return JSON.stringify({ scripts: window.scripts });
  },
};
const paths = window.cook
  ? ["Cargo.toml", "game/project.godot"]
  : [
      ...(window.mixed ? ["demo.csproj", "editor.csproj"] : []),
      "tsconfig.json",
      "bun.lock",
      "package.json",
      "src-tauri/tauri.conf.json",
      "src-tauri/Cargo.toml",
    ];
function Fixture() {
  const [page, show] = useState("Welcome to your project");
  const [command, edit] = useState("");
  const root = "Studio";
  const choose = () => show("Set up run");
  return (
    <Modal key={page} title={page} close={choose}>
      {page === "Set up run" ? (
        <ChooseShortcut
          slot="run"
          items={window.saved}
          discover={() => show("Find project actions")}
          choose={(item) => {
            edit(item?.body ?? "");
            show("Review action");
          }}
          ask={() => {
            throw Error("Unexpected agent request");
          }}
        />
      ) : page === "Review action" ? (
        <>
          <textarea
            aria-label="Shell command"
            value={command}
            onChange={(e) => edit(e.target.value)}
          />
          <ScriptReview command={command} root={root} branch="main" />
        </>
      ) : (
        <ProjectSetup
          local={{
            root,
            paths,
            entries: window.saved,
            notify: (message) => (window.failure = message),
            back: page === "Find project actions",
            save: async (items) => {
              await saveDiscovered(project, items, async () => {
                if (window.pendingSave)
                  await new Promise(
                    (_, reject) =>
                      (window.failFlush = () => reject(Error("No space"))),
                  );
              });
              choose();
            },
          }}
          project="Studio"
          skip={choose}
          submit={() => {
            throw Error("Unexpected agent request");
          }}
        />
      )}
    </Modal>
  );
}
createRoot(document.getElementById("root")).render(<Fixture />);
