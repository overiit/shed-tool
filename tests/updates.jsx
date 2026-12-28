import { createRoot } from "react-dom/client";
import { Updates, Installing, useUpdates } from "../src/Updates";
let abort;
window.calls = [];
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
window.__TAURI_INTERNALS__ = {
  transformCallback: () => 0,
  unregisterCallback: () => {},
  invoke: async (cmd, data) => {
    if (cmd !== "request") return 1;
    window.calls.push(data.op);
    if (data.op === "check")
      return { available: true, version: "2.4.0", size: 2048 };
    if (data.op === "download" && window.pause)
      await new Promise((ok, no) => (abort = no));
    if (data.op === "cancel") abort(Error("Cancelled"));
    if (data.op === "install") throw Error("Installer test");
  },
};
function App() {
  const state = useUpdates();
  return (
    <>
      <Updates
        state={state}
        prepare={async () => {
          window.calls.push("flush");
          if (window.block && window.calls.at(-2) === "download")
            throw Error("Job started");
        }}
      />
      <Installing state={state} />
    </>
  );
}
createRoot(document.body).render(<App />);
