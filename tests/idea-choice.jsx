import { createRoot } from "react-dom/client";
import { useState } from "react";
import { prepareWorkspaceDraft } from "../src/WorkspaceStart";
import { blank, addChat } from "../src/state";
import { Workspace } from "../src/session";
import { Catalog } from "../src/catalog";
import { Composer } from "../src/chat";
import { screenshot } from "./idea-picture";
import { readProposals } from "../src/investigation";

async function fixture() {
  const p = blank();
  const chat = addChat(p, "main");
  chat.investigation = { concepts: false };
  chat.title = "Where should exports live?";
  p.messages.push({
    thread: chat.id,
    text: "Earlier context",
    attachments: [],
    role: "user",
  });
  const records = [
    {
      title: "Export each location inline",
      body: "Place Export CSV beside each location. This saves a click for a single site but adds a button to every row. Check the file contains only that location.",
      reference: 1,
      image: 1,
    },
    {
      title: "Group exports in a side panel",
      body: "Show the total before downloading. This keeps the list clean but uses more horizontal space. Check the count updates when a filter changes.",
      reference: 1,
      image: 2,
    },
    {
      title: "Support keyboard export",
      body: "Offer a shortcut for the selected row.",
    },
  ];
  const { ideas } = readProposals(
    records.map((raw) => "SHED_IDEA: " + JSON.stringify(raw)).join("\n"),
    chat.id,
    [],
    [await screenshot(0)],
    [await screenshot(1), await screenshot(2)],
  );
  p.entries = ideas.map((idea, i) => ({ ...idea, updated: 100 - i }));
  p.entries.push({
    ...p.entries[0],
    id: "secret",
    title: "Sensitive",
    attachments: [{ ...ideas[0].attachments[0], privateChat: true }],
  });
  p.taskView = "suggestions";
  const ws = new Workspace("/demo", p, () => {}, console.warn);
  function App() {
    const [draft, set] = useState();
    const [, redraw] = useState(0);
    ws.save = () => redraw((v) => v + 1);
    window.restrict = () => {
      chat.privateChat = true;
      ws.save();
    };
    window.change = () => {
      p.entries[0].updated++;
      ws.save();
    };
    return (
      <main
        className="shell desktop"
        style={{ display: "flex", height: "100vh" }}
      >
        {!draft ? (
          <Catalog
            task
            ws={ws}
            preview={(item) => (window.preview = item.name)}
            plan={async (idea) => {
              const next = await prepareWorkspaceDraft(
                window.readOnly
                  ? { ...chat, investigation: undefined, readonly: true }
                  : chat,
                "main",
                !!window.existing,
                () => !window.switched,
                (text) => (window.notice = text),
                { idea },
              );
              if (!next) return;
              window.review = {
                text: next.draft,
                image: next.attachments[0]?.name,
                stages: p.entries.map((r) => r.stage),
                chats: p.chats.length,
              };
              set(next);
            }}
          />
        ) : (
          <div className="compose measure">
            <Composer
              start
              chat={draft}
              branch="main"
              ws={ws}
              root="/demo"
              refresh={ws.save}
              send={() => {
                throw Error("Unexpected send");
              }}
            />
          </div>
        )}
      </main>
    );
  }
  createRoot(document.querySelector("#root")).render(<App />);
}
void fixture();
