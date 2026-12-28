import { createRoot } from "react-dom/client";
import {
  Editor,
  EditorOpen,
  useEditorNavigation,
  flushDrafts,
} from "../src/Editor";
import { EditorView } from "@codemirror/view";
import { get } from "idb-keyval";
import { ResponseText } from "../src/response";
import { type Repo } from "../src/native";
import { useState } from "react";
import { type Attachment, dropped } from "../src/media";

const db: Record<string, string> = {
  "game/chef.gd":
    'extends Node\r\nvar counter = 2\r\nvar menu = "res://game/menu.html"',
  "game/menu.html": "<main><button>Play</button></main>",
  "README.md": "# Kitchen",
};
const requests: string[] = [];
let failSearch = false;
Object.assign(window, {
  db,
  requests,
  breakNextSearch: () => (failSearch = true),
  flushDrafts,
  draft: (path: string) => get("editor:" + JSON.stringify(["shed", path])),
  selection: () => {
    const view = EditorView.findFromDOM(
      document.querySelector(".sourceEditor .cm-editor") as HTMLElement,
    );
    return view?.state.selection.main.head;
  },
  __TAURI_INTERNALS__: {
    invoke: async (
      _: string,
      {
        op,
        args,
      }: {
        op: string;
        args: { path: string; text: string; original: string; query: string };
      },
    ) => {
      requests.push(op);
      if (op === "searchText" && failSearch) {
        failSearch = false;
        throw Error("Temporarily unavailable");
      }
      if (op === "searchStamp") return { unchanged: true };
      if (op === "readText") return db[args.path];
      if (op === "saveText" && db[args.path] !== args.original)
        throw Error("Changed on disk");
      if (op === "saveText" || op === "createText") db[args.path] = args.text;
      if (op === "searchText")
        return {
          stamp: "first",
          scanned: 3,
          hits:
            args.query === "many"
              ? Array.from({ length: 500 }, (_, i) => ({
                  path: "game/chef.gd",
                  line: i + 1,
                  text: "many",
                  offset: 0,
                  size: 4,
                }))
              : [
                  {
                    path: "game/chef.gd",
                    text: "var counter = 2",
                    line: 2,
                    column: 4,
                    offset: 4,
                    size: 7,
                  },
                ],
          skipped: 0,
        };
    },
  },
});
function Fixture() {
  const [n, set] = useState(0);
  const [busy, working] = useState(false);
  const [picked, add] = useState<Attachment[]>([]);
  const root = "shed";
  Object.assign(window, {
    grow() {
      for (let i = 0; i < 10000; i++)
        db["assets/props/prop-" + i + ".gd"] = "var counter=1";
      set((x) => x + 1);
    },
  });
  const editor = useEditorNavigation(root, () => {});
  Object.assign(window, { working, editor, busy });
  const files = Object.keys(db).map((source) => ({
    source,
    name: source.split("/").pop()!,
    url: "",
  }));
  return (
    <EditorOpen.Provider value={editor.open}>
      <div className="work row" style={{ height: "85vh" }}>
        <Editor
          refreshing={busy}
          captureRef={editor.captureRef}
          files={files}
          repo={{ root, changes: [] } as unknown as Repo}
          target={editor.target}
          attach={(a) => add([...picked, a])}
          refresh={() => set(n + 1)}
        />
      </div>
      <div
        className="composer"
        style={{ height: 32 }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) =>
          dropped(
            e,
            (a) => add([...picked, a]),
            () => {},
          )
        }
      >
        Drop here {picked.map((x) => x.source).join(", ")}
        <textarea rows={1} aria-label="Message" />
      </div>
      <ResponseText
        text="[Menu](game/menu.html#L1)"
        root={root}
        preview={() => {}}
        apply={() => {}}
      />
    </EditorOpen.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
