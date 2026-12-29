import { createRoot } from "react-dom/client";
import { Feed } from "../src/chat";
import { blank, newChat } from "../src/state";
import { Workspace } from "../src/session";
const root = createRoot(document.getElementById("root"));
window.display = ({ url, key, projectId, keyId, id, agent }) => {
  const chat = newChat("restaurant");
  const origin = { url, keyId, project: projectId };
  const message = {
    role: "assistant",
    thread: chat.id,
    id,
    author: "Studio",
    branch: "restaurant",
    attachments: [],
    events: [],
    runnerOrigin: origin,
    state: "interrupted",
    at: Date.now() - 84000,
    text: "",
    remoteAction: agent
      ? undefined
      : {
          origin,
          name: "Export for Linux",
          device: "Studio",
          platform: "linux / x64",
          source: {
            head: "6a974ec912e0" + "a".repeat(28),
            tree: "2".repeat(40),
            count: 2,
          },
          stage: "running",
          zip: true,
        },
  };
  const p = blank();
  p.messages.push(message);
  const render = () =>
    root.render(
      <main className="shell desktop" style={{ display: "block" }}>
        <section style={{ width: "min(680px,100vw)", margin: "64px auto" }}>
          <Feed chat={chat} root="/demo" ws={ws} />
        </section>
      </main>,
    );
  const ws = new Workspace("fixture", p, render, () => {});
  ws.client = { config: { url, key, projectId } };
  ws.session = { keyId };
  ws.save = render;
  ws.publish = () => {};
  window.switchMember = () => {
    ws.client = { config: { url, key, projectId } };
    ws.session = { keyId: "different" };
    render();
  };
  window.outcome = () => ({
    attachments: message.attachments.map((x) => x.name),
    state: message.state,
    text: message.text,
  });
  render();
};
