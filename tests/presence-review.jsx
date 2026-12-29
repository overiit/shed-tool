import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Composer } from "../src/chat";
import { SharingOptions } from "../src/Team";
import { Modal } from "../src/ui";
import { Workspace } from "../src/session";
import { blank, addChat } from "../src/state";
import { usePresence } from "../src/presence";
import { clearHiddenChanges, hiddenChanges } from "../src/private-paths";
import { connectProject } from "../src/reconnect";

const root = createRoot(document.getElementById("root"));
const folder = "/studio";
const make = (id) => new Workspace(folder, blank(), () => {}, console.warn, id);
const shared = make("shared"),
  local = make("local"),
  second = make("second");
const team = addChat(shared.p, "lighting");
const secret = addChat(shared.p, "lighting");
secret.privateChat = true;
const personal = addChat(local.p, "lighting");
const other = addChat(second.p, "lighting");
const choices = [
  { ws: shared, chat: team },
  { ws: shared, chat: secret },
  { ws: local, chat: personal },
  { ws: second, chat: other },
];
function Fixture() {
  const [index, show] = useState(0);
  const [repo, update] = useState({ root: folder, changes: [] });
  const [options, set] = useState();
  const [ChatPage, focus] = useState(true);
  const [, draw] = useState(0);
  const { ws, chat } = choices[index];
  ws.render = () => draw((n) => n + 1);
  window.view = show;
  window.setActive = focus;
  window.change = (path) =>
    update({
      root: folder,
      changes: path ? [{ path, index: "?", work: "?", oldPath: null }] : [],
    });
  window.detach = () => {
    chat.attachments = [];
    ws.render();
  };
  window.clean = () => {
    const marker = hiddenChanges(folder);
    if (marker) clearHiddenChanges(folder, marker);
    update({ root: folder, changes: [] });
  };
  const presence = usePresence(ws, chat, repo, ChatPage && !options);
  return (
    <div
      onPointerMove={presence.onPointerMove}
      className="shell desktop"
      style={{
        display: "grid",
        gridTemplateColumns: "1fr",
        placeItems: "center",
        height: "100vh",
      }}
    >
      <section style={{ width: "min(95vw,680px)" }}>
        <div className="row">
          <strong className="grow">Evening lighting</strong>
          {ws.client && (
            <button onClick={() => set(ws.p.config)}>
              Nickname and presence
            </button>
          )}
        </div>
        <Composer
          key={chat.id}
          chat={chat}
          root={folder}
          branch="lighting"
          ws={ws}
          refresh={ws.render}
          onTyping={presence.onTyping}
          send={() => {
            throw Error("unexpected send");
          }}
          newConversation={
            ws === shared ? () => show(chat.privateChat ? 0 : 1) : undefined
          }
          preview={() => {}}
        />
      </section>
      {options && (
        <Modal title="Nickname and presence" close={() => set(undefined)}>
          <SharingOptions value={options} change={set} />
          <footer className="row">
            <span className="grow" />
            <button
              className="primary"
              onClick={async () => {
                await connectProject(ws, options, "settings", "Studio");
                set(undefined);
              }}
            >
              Save profile
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}
window.connectTeam = async (config, observer = false) => {
  await shared.connect(config);
  window.peer = () => shared.peers.find((p) => p.nickname === "Ali");
  if (observer) return;
  await second.connect({
    ...config,
    nickname: "Guest",
    deviceId: crypto.randomUUID(),
  });
  window.ids = [team.id, secret.id, personal.id, other.id];
  window.connected = () => shared.status === "Connected";
  root.render(<Fixture />);
};
