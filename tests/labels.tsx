import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Assets } from "../src/panels";
import { RepoFiles } from "../src/files";
import { ResponseText } from "../src/response";
import { Composer } from "../src/chat";
import { newChat } from "../src/state";
const chat = newChat("main");
const items = [
  "game/art/potato.obj",
  "game/art/plate.obj",
  "game/art/icon.png",
  "game/logic/score.gd",
  "README.md",
].map((source) => ({
  name: source.split("/").pop()!,
  source,
  url: URL.createObjectURL(
    new Blob(
      [
        source.endsWith("obj")
          ? "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"
          : source.endsWith("png")
            ? '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="orange"/></svg>'
            : "Score test",
      ],
      { type: source.endsWith("png") ? "image/svg+xml" : "text/plain" },
    ),
  ),
}));
const reply = [
  "```shed-tags",
  JSON.stringify([
    {
      path: items[0].source,
      tags: ["food"],
      attributes: { color: "gold", type: "vegetable" },
    },
    { path: items[1].source, tags: ["crockery"] },
    { path: "../outside.obj", tags: ["hidden"] },
  ]),
  "```",
].join("\n");
function Fixture() {
  const [, draw] = useState(0),
    [doc, publish] = useState("");
  const refresh = () => draw((x) => x + 1);
  return (
    <RepoFiles.Provider
      value={{
        branch: "main",
        items: () => items,
        include: () => {},
        removeImports: () => {},
        draft: (s) => {
          chat.draft = s;
          refresh();
        },
        scope: "labels",
        publishTags: (_, body) => publish(body),
      }}
    >
      <section
        className="assetPage mediaShelf pageBody"
        style={{ height: 490 }}
      >
        <Assets
          items={items}
          scope="labels"
          disabled={[]}
          attach={(a) => {
            chat.attachments.push(a);
            refresh();
          }}
          launchFile={() => {}}
          importFiles={() => {}}
          inspect={() => null}
          play={() => {}}
        />
      </section>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "390px 1fr",
          padding: 15,
        }}
      >
        <ResponseText
          text={reply}
          root="root"
          preview={() => {}}
          apply={() => {}}
        />
        <Composer
          chat={chat}
          branch="main"
          refresh={refresh}
          send={() => {
            throw Error("Unexpected send");
          }}
          preview={() => {}}
        />
      </div>
      <output>{doc}</output>
    </RepoFiles.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
