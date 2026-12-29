import { createRoot } from "react-dom/client";
import { Feed } from "../src/chat";
import { newChat } from "../src/state";
const root = createRoot(document.getElementById("root"));
Object.defineProperty(navigator, "clipboard", {
  value: {
    writeText: async (text) => {
      window.copied = text;
    },
  },
});
window.display = ({ text, output, contact, zip = true }) => {
  const chat = newChat("restaurant");
  const message = {
    author: "Kitchen PC",
    thread: chat.id,
    role: "assistant",
    id: "build-" + chat.id,
    attachments: [],
    checkpoint: "snapshot",
    state: "failed",
    at: 12345,
    text,
    remoteAction: {
      device: "Kitchen PC",
      name: "Export for Windows",
      platform: "win32 / x64",
      ended: 20345,
      zip,
      stage: "finishing",
      contact,
    },
    events: output.map((text) => ({ type: "tool", text })),
  };
  root.render(
    <main className="shell desktop" style={{ display: "block" }}>
      <section
        style={{
          maxWidth: "min(780px,100vw)",
          margin: "64px auto",
          width: "100%",
        }}
      >
        <Feed
          chat={chat}
          root="/demo"
          ws={{
            jobs: new Map(),
            p: { messages: [message] },
            canRecover: () => false,
          }}
          openRunnerHelp={(page) => {
            window.opened = page;
          }}
        />
      </section>
    </main>,
  );
};
