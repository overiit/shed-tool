import { set } from "idb-keyval";
import { createRoot } from "react-dom/client";
import { Modal } from "../src/ui";
import { Preferences } from "../src/Preferences";
import { UsageSummary } from "../src/usage";
const chats = [
  {
    id: "f",
    branch: "counter-layout",
    title: "Widen the serving counter",
    closed: true,
  },
  { id: "g", branch: "main", title: "Check order timing" },
  { id: "a", branch: "old", title: "Replace dish icons" },
  {
    id: "private",
    branch: "local-draft",
    title: "Private draft",
    privateChat: true,
  },
];
const messages = [];
function add(
  i,
  day,
  hour,
  usageSource,
  model,
  input_tokens,
  output_tokens,
  total_cost_usd,
) {
  const chat = chats[i];
  const at = new Date();
  at.setDate(at.getDate() - day);
  at.setHours(hour, Math.round(hour * 1.5), 12);
  const id = String(messages.length);
  messages.push({
    id,
    branch: chat.branch,
    thread: chat.id,
    at: +at,
    role: "assistant",
    author: model === "sonnet" ? "Claude Code" : "Codex",
    text: "hidden transcript",
    usageSource,
    events: [
      {
        type: "usage",
        id,
        text: "Usage",
        usage: {
          model,
          input_tokens,
          output_tokens,
          total_cost_usd,
          private: "internal",
        },
      },
    ],
  });
}
for (let i = 1; i < 20; i++)
  add(
    i % 3,
    i,
    11,
    "local",
    "gpt-5.3-codex",
    1307 * (((i * i) % 11) + 1),
    317 * i,
  );
add(0, 0, 15, "local", "gpt-5.3-codex", 14280, 3241);
add(0, 0, 14, "local", "sonnet", 8530, 1390, 0.12);
add(1, 0, 10, "runner", "sonnet", 18730, 4160, 0.25);
add(2, 0, 9, "shared", "gpt-5.3-codex", 5210, 1830);
add(3, 0, 18, "local", "sensitive", 50, 90);
if (window.multiple) {
  const latest = messages.at(-5);
  latest.state = "interrupted";
  latest.events.push(
    {
      type: "usage",
      id: latest.id,
      text: "Claude Code usage",
      usage: {
        model: "sonnet",
        input_tokens: 7200,
        cache_creation_input_tokens: 3000,
        cache_read_input_tokens: 11500,
        output_tokens: 2100,
        internal: "omit-me",
      },
    },
    {
      type: "usage",
      id: latest.id,
      text: "Usage",
      usage: {
        model: "gpt-5.3-codex",
        input_tokens: 5400,
        cached_input_tokens: 6500,
        output_tokens: 310,
      },
    },
  );
}
Promise.all([
  ...messages
    .slice(-5)
    .map((m) => set(JSON.stringify(["message", "indexed", m.id]), m)),
  set("project:indexed", {
    chats: [{ ...chats[0], title: "Counter".repeat(16) }, chats[3]],
    messageIds: messages.slice(-5).map((m) => m.id),
  }),
  set("project:other", {
    messages: messages.slice(-5),
    chats: [{ ...chats[0], title: "Deli lunch rush" }, chats[3]],
  }),
]).then(() =>
  createRoot(document.querySelector("#root")).render(
    <Modal title="Settings" wide close={() => {}}>
      <Preferences page="Usage history" select={() => {}}>
        <UsageSummary
          chats={chats}
          messages={messages}
          project="kitchen"
          projects={[
            { id: "kitchen", title: "Demo kitchen", path: "kitchen" },
            { id: "indexed", title: "Indexed history", path: "indexed" },
            { id: "other", title: "Neighbourhood deli", path: "other" },
          ]}
          workspaces={[
            { branch: "main", path: "here" },
            { branch: "counter-layout", path: "side" },
          ]}
          revision={1}
          openChat={(target) => {
            window.opened = target;
          }}
        />
      </Preferences>
    </Modal>,
  ),
);
