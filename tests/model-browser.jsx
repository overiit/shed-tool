import { createRoot } from "react-dom/client";
import { useState, useReducer } from "react";
import { Gallery } from "../src/media";
import { photoNotes, PhotoNotes, NoteLinks } from "../src/PhotoNotes";
import { localFile } from "../src/files";
import { modelPeers } from "./model-peers";
const { alice, bob, events } = modelPeers();
function Fixture() {
  const [, render] = useReducer((x) => x + 1, 0);
  const [view, select] = useState();
  const [ws, show] = useState(alice);
  const parent = ws.p.messages[0],
    chat = ws.p.chats.find((c) => c.id === parent.thread);
  ws.save = render;
  async function swap() {
    const peer = ws === alice ? bob : alice;
    await ws.pending;
    await peer.receive(peer.client, events);
    peer.p.messages[0].attachments = parent.attachments;
    select();
    show(peer);
  }
  return (
    <>
      <input
        hidden
        type="file"
        onChange={(e) => {
          parent.attachments = [localFile(e.target.files[0])];
          render();
        }}
      />
      <button onClick={swap}>Switch profile</button>
      <div className="work row" style={{ width: 1050, height: 550 }}>
        <section className="conversation channel flexcol grow">
          <div className="feed grow">
            {parent.attachments.length > 0 && (
              <Gallery
                items={parent.attachments}
                notes={photoNotes(parent, ws.p.messages, view, select)}
              />
            )}
            <NoteLinks
              parent={parent}
              rows={ws.p.messages}
              ws={ws}
              select={select}
            />
          </div>
        </section>
        {view && (
          <section style={{ width: 360 }} className="discussionPane flexcol">
            <PhotoNotes
              ws={ws}
              chat={chat}
              parent={parent}
              view={view}
              select={select}
              attach={(items) => {
                chat.attachments.push(...items);
                render();
              }}
            />
          </section>
        )}
      </div>
      <output>{chat.attachments.map((a) => a.name).join(" ")}</output>
    </>
  );
}
createRoot(document.querySelector("#root")).render(<Fixture />);
