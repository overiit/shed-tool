import { createRoot } from "react-dom/client";
import { useState } from "react";
import { blank } from "../src/state";
import { Catalog } from "../src/catalog";

const project = blank();
function Fixture() {
  const [, render] = useState(0);
  const ws = {
    p: project,
    save: () => render((v) => v + 1),
    entryDraft: (item) => item,
    missingCount: () => 0,
    edit: (item) => {
      const prev = project.entries.find((e) => e.id === item.id);
      if (prev) Object.assign(prev, item);
      else project.entries.push(item);
      ws.save();
      return true;
    },
  };
  return (
    <div className="desktop shell" style={{ display: "flex", height: "100vh" }}>
      <Catalog task ws={ws} />
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Fixture />);
