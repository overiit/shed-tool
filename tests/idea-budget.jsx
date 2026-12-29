import { createRoot } from "react-dom/client";
import { useReducer } from "react";
import { blank, addChat } from "../src/state";
import { Workspace } from "../src/session";
import { Composer } from "../src/chat";
window.calls = [];
window.staged = {};
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
window.__TAURI_INTERNALS__ = {
  transformCallback: () => 0,
  unregisterCallback: () => {},
  invoke: async (cmd, data) => {
    if (cmd !== "request") return 1;
    if (data.service === "agent" && data.op === "stage") {
      window.staged[data.args.id] = atob(data.args.data);
      return;
    }
    if (data.service !== "agent" || data.op !== "run")
      throw Error("Unexpected native action");
    window.calls.push(data.args);
    if (window.pause)
      await new Promise((ok) => {
        window.pause = false;
        window.resume = ok;
      });
    const dataUrl = document.createElement("canvas").toDataURL().split(",")[1];
    return {
      text: 'SHED_IDEA: {"title":"Improve contrast","body":"Test the pickup zone in low light.","image":2}',
      concepts: [3, 2, 1].map((n) => ({
        name: "concept-" + n + ".png",
        data: dataUrl,
      })),
    };
  },
};
const project = blank();
const chat = addChat(project, "main");
chat.investigation = { concepts: false };
chat.delegate = true;
const workspace = new Workspace(
  "fixture",
  project,
  () => {},
  (text) => (window.notice = text),
);
window.project = project;
function App() {
  const [, render] = useReducer((v) => v + 1, 0);
  workspace.save = render;
  return (
    <main
      className="desktop shell"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        height: "100vh",
      }}
    >
      <section
        className="chatDock channel"
        style={{ width: "min(890px,96vw)" }}
      >
        <div className="compose measure">
          <Composer
            chat={chat}
            root="test"
            ws={workspace}
            busy={workspace.jobs.has("test")}
            branch={chat.branch}
            preview={() => {}}
            refresh={render}
            send={() => workspace.send("test", chat)}
          />
        </div>
      </section>
    </main>
  );
}
createRoot(document.querySelector("#root")).render(<App />);
