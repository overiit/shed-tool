import { createRoot } from "react-dom/client";
import { Editor, EditorOpen, useEditorNavigation } from "../src/Editor";
import { ResponseText } from "../src/response";
import { type Repo } from "../src/native";
import { useState } from "react";

const db: Record<string, string> = {
  "game/chef.gd":
    'extends Node\r\nvar counter = 2\r\nvar menu = "res://game/menu.html"',
  "game/menu.html": "<main><button>Play</button></main>",
  "README.md": "# Kitchen",
};
Object.assign(window, {
  db,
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
      if (op === "readText") return db[args.path];
      if (op === "saveText" && db[args.path] !== args.original)
        throw Error("Changed on disk");
      if (op === "saveText" || op === "createText") db[args.path] = args.text;
      if (op === "searchText")
        return {
          scanned: 3,
          hits: [
            {
              path: "game/chef.gd",
              text: "var counter = 2",
              line: 2,
              column: 4,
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
  const root = "shed";
  const editor = useEditorNavigation(root, () => {});
  const files = Object.keys(db).map((source) => ({
    source,
    name: source.split("/").pop()!,
    url: "",
  }));
  return (
    <EditorOpen.Provider value={editor.open}>
      <div className="work row" style={{ height: "85vh" }}>
        <Editor
          files={files}
          repo={{ root, changes: [] } as unknown as Repo}
          target={editor.target}
          attach={() => {}}
          refresh={() => set(n + 1)}
        />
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
