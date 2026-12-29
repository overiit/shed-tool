import { createRoot } from "react-dom/client";
import { useState } from "react";
import { prepareWorkspaceDraft } from "../src/WorkspaceStart";
import { blank, addChat } from "../src/state";
import { Workspace } from "../src/session";
import { Catalog } from "../src/catalog";
import { Composer } from "../src/chat";
import { localFile } from "../src/files";
import { readProposals } from "../src/investigation";

async function screenshot(slot) {
  const canvas = document.createElement("canvas");
  canvas.width = 820;
  canvas.height = 440;
  const c = canvas.getContext("2d");
  function box(x, y, w, h, color, r = 0) {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  function text(content, x, y, style = "20px sans-serif", color = "#2c3a36") {
    c.fillStyle = color;
    c.font = style;
    c.fillText(content, x, y);
  }
  box(0, 0, 820, 440, "#f7f6f0");
  box(0, 0, 820, 66, "#23473f");
  text("Field notes", 34, 43, "bold 25px sans-serif", "#fffbec");
  text("Observations    /    June", 530, 42, "20px sans-serif", "#cbe4d7");
  text("Shoreline survey", 38, 132, "bold 38px sans-serif");
  const rows = [
    ["North inlet", "18 records"],
    ["East cove", "9 records"],
    ["Mill pond", "12 records"],
  ];
  rows.forEach(([name, count], i) => {
    const y = 188 + 80 * i;
    box(40, y, slot === 2 ? 410 : 738, 2, "#d6dbce");
    text(name, 44, y + 48, "bold 24px sans-serif");
    text(count, 295, y + 48);
    if (slot === 1) {
      box(571, y + 18, 200, 45, "#e1e9db", 7);
      text("Export CSV", 613, y + 48, "bold 20px sans-serif", "#23473f");
    }
  });
  if (slot === 2) {
    box(483, 187, 300, 224, "#e4e9dd", 12);
    text("Export records", 506, 233, "bold 25px sans-serif");
    text("All 39 records as CSV", 506, 277);
    box(506, 322, 251, 59, "#23473f", 7);
    text("Download", 569, 359, "bold 22px sans-serif", "#fffbec");
  } else if (!slot) text("More", 710, 131);
  const file = new File(
    [await new Promise((ok) => canvas.toBlob(ok))],
    slot ? "concept-" + slot + ".png" : "survey.png",
    { type: "image/png" },
  );
  return localFile(file);
}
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
