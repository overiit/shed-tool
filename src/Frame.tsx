import { Minus, Square, X, Copy } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

export function Frame() {
  const [context, setContext] = useState("");
  const [maximized, setMax] = useState(false);
  const win = isTauri() ? getCurrentWindow() : undefined;
  useEffect(() => {
    if (!win) return;
    const update = (e: Event) => setContext((e as CustomEvent<string>).detail);
    window.addEventListener("shed-frame", update);
    const check = () => win.isMaximized().then(setMax);
    void check();
    const stop = win.onResized(check);
    return () => {
      window.removeEventListener("shed-frame", update);
      void stop.then((f) => f());
    };
  }, []);
  if (!win) return null;
  return (
    <header className="frame" data-tauri-drag-region="">
      <span>
        <img src="/shed.svg" width="17" alt="" />
        Shed
      </span>
      <div data-tauri-drag-region="" className="frameDrag grow">
        <span>{context}</span>
      </div>
      <div id="agentSlot" />
      <button title="Minimize" onClick={() => win.minimize()}>
        <Minus />
      </button>
      <button
        title={maximized ? "Restore window" : "Maximize"}
        onClick={() => win.toggleMaximize()}
      >
        {maximized ? <Copy /> : <Square />}
      </button>
      <button title="Close window" onClick={() => win.close()}>
        <X />
      </button>
    </header>
  );
}
