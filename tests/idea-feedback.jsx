import { createRoot } from "react-dom/client";
import { useReducer, useState } from "react";
import { blank, addChat, entry, load } from "../src/state";
import { Workspace } from "../src/session";
import { Catalog } from "../src/catalog";
import { Composer } from "../src/chat";
import { screenshot } from "./idea-picture";
import { proposed, dismissed } from "../src/investigation";

const root = createRoot(document.querySelector("#root"));
window.connectTeam = async (config) => {
  const p = blank();
  p.taskView = "suggestions";
  const ws = new Workspace("field-notes", p, () => {}, console.warn);
  await ws.connect(config);
  const chat = addChat(p, "main");
  chat.investigation = { concepts: false };
  const subject = "Export each location inline";
  window.seed = async () =>
    ws.edit({
      ...entry(
        "task",
        subject,
        "Place an Export CSV button beside each location. Test that the export contains just one location.",
      ),
      stage: proposed,
      investigation: "export-review",
      attachments: [await screenshot(1), await screenshot(0)],
    });
  window.entries = () => p.entries;
  window.saved = async () => {
    await ws.flush(true);
    return (await load(ws.id)).entries.find((e) => e.title === subject)
      ?.dismissalReason;
  };
  window.draft = () =>
    Promise.all(
      chat.attachments.map(async (a) => ({
        file: a.name,
        text: a.name.endsWith(".md") ? await a.file.text() : "",
      })),
    );
  function Fixture() {
    const [context, investigate] = useState(false);
    const [, redraw] = useReducer((v) => v + 1, 0);
    ws.render = redraw;
    window.restrict = () => {
      chat.privateChat = true;
      redraw();
    };
    window.probe = () => {
      for (const props of [
        { sharedProject: "other" },
        {
          sharedProject: ws.p.config.projectId,
          attachments: [{ privateChat: true }],
        },
      ])
        p.entries.push({
          ...entry("task", "Excluded"),
          stage: dismissed,
          dismissalReason: "Sensitive",
          ...props,
        });
      redraw();
    };
    return (
      <main
        className="shell desktop"
        style={{ display: "flex", height: "100vh" }}
      >
        {context ? (
          <div className="compose measure">
            <Composer
              chat={chat}
              root="workspace"
              ws={ws}
              branch="main"
              refresh={redraw}
              send={() => {
                throw Error("Unexpected send");
              }}
            />
          </div>
        ) : (
          <Catalog
            task
            ws={ws}
            preview={() => {}}
            investigate={() => investigate(true)}
          />
        )}
      </main>
    );
  }
  root.render(<Fixture />);
};
