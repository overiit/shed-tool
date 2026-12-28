import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Assets } from "../src/panels";
import { useExplorerSize } from "../src/explorer-size";

const items = Array.from({ length: 10000 }, (_, i) => {
  const name = "texture-" + i + ".png";
  return {
    name,
    source: "textures/set-" + Math.floor(i / 100) + "/" + name,
    url:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E#" + i,
  };
});
const disabled: string[] = [];
function Fixture() {
  const [full, expand] = useState(false),
    [thread, setThread] = useState(1),
    [attached, report] = useState("");
  const explorer = useExplorerSize(full, "fixture");
  return (
    <>
      <button onClick={() => explorer.resize(() => expand(!full))}>
        Resize
      </button>
      <button onClick={() => setThread(thread + 1)}>Next thread</button>
      <output>{attached}</output>
      <section
        ref={explorer.ref}
        style={{ width: full ? 1500 : 360, height: 720 }}
        className={(full ? "assetPage" : "assetRail") + " mediaShelf pageBody"}
      >
        <Assets
          scope="fixture"
          compact={!full}
          items={items}
          disabled={disabled}
          attach={(a) => report(thread + ":" + a.name)}
          play={() => {}}
          importFiles={() => {}}
          launchFile={() => {}}
          inspect={() => null}
        />
      </section>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
