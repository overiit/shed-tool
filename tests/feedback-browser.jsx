import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Workspace } from "../src/session";
import { blank } from "../src/state";
import { SharedWorkspaces } from "../src/SharedWorkspaces";
import { Discussion } from "../src/chat";

const project = blank();
const ws = new Workspace("kitchen", project, () => {}, console.error);
const root = createRoot(document.getElementById("root"));
const local = [
  { branch: "main" },
  { branch: "lighting" },
  { branch: "service" },
];
function Fixture() {
  const [parent, select] = useState();
  const [, render] = useState(0);
  ws.render = () => render((i) => i + 1);
  const chat = project.chats.find((c) => c.id === parent?.thread);
  return (
    <div className="desktop shell" style={{ display: "flex", height: "100vh" }}>
      <div
        className="work row grow"
        style={{ minWidth: 0, alignItems: "stretch" }}
      >
        <SharedWorkspaces
          openFile={() => {}}
          selected="lighting"
          ws={ws}
          local={local}
          replies={{ ws, select }}
        />
        {parent && chat && (
          <section className="discussionPane flexcol" style={{ width: 350 }}>
            <Discussion
              ws={ws}
              chat={chat}
              parent={parent}
              close={() => select()}
            />
          </section>
        )}
      </div>
    </div>
  );
}
window.connectTeam = async (config) => {
  await ws.connect(config);
  root.render(<Fixture />);
};
window.sendQuestion = async () => {
  const text =
    "The evening lighting is ready. Here is the new view from the kitchen.";
  return ws.client.publish(
    "message",
    {
      id: crypto.randomUUID(),
      title: "Dinner service",
      author: "Ali",
      role: "user",
      text,
      at: Date.now(),
      files: [],
      events: [],
    },
    { thread: crypto.randomUUID(), branch: "lighting" },
  );
};
