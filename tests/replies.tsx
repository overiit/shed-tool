import { runRemote, type Target } from "../src/runner-client";
import { serverHeaders, VERSION } from "../sync/version";
import { Workspace } from "../src/session";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Composer } from "../src/chat";
import { ResponseText } from "../src/response";
import { Suggestions, nextSuggestion } from "../src/suggestions";
import { newChat, type Message } from "../src/state";

const fence = (kind: string, data: unknown) =>
  [
    "```" + kind,
    typeof data === "string" ? data : JSON.stringify(data),
    "```",
  ].join("\n");
const text = [
  "## Lighting pass",
  "Reduced **frame time**.",
  fence("shed-chart", {
    title: "Frame time in ms",
    type: "line",
    labels: ["Day", "Dusk", "Night"],
    values: [17, 15, 12],
  }),
  fence("shed-graph", {
    nodes: ["Kitchen", "Light", "Material"],
    edges: [
      ["Kitchen", "Light"],
      ["Light", "Material"],
    ],
  }),
  fence("shed-canvas", {
    objects: [{ type: "rect", x: 20, y: 20, w: 80, h: 80 }],
  }),
  fence("shed-scene", {
    objects: [
      { type: "box", size: [3, 1, 1] },
      { type: "sphere", position: [0, 1, 0] },
    ],
  }),
  "[Prop](counter.obj) and [Numbers](stats.chart.json)",
  fence(
    "shed-html",
    '<div style="background:#54882a;color:white;padding:8px" onclick="alert(1)">Preview</div><script>fetch("https://test.invalid/injected")</script><img src="https://test.invalid/img"><iframe src="https://test.invalid/frame"></iframe>',
  ),
  fence("shed-form", [
    { label: "Mood", options: ["Day", "Night"], value: "Day" },
    { label: "Shadows", type: "toggle", value: true },
  ]),
  fence("text", "SHED_ACTION: hidden | should stay code"),
  "SHED_RUN: Mac | Build",
  "SHED_WORKSPACE: Dining room | Adjust the dining room.\nSHED_WORKSPACE: Patio | Update the patio.\nSHED_NEXT: can we check nighttime too?",
].join("\n\n");
const urls: Record<string, string> = {
  "root/stats.chart.json": URL.createObjectURL(
    new Blob([
      JSON.stringify({
        type: "bar",
        title: "Runs",
        labels: ["East", "West"],
        values: [1, 3],
      }),
    ]),
  ),
  "root/counter.obj": URL.createObjectURL(
    new Blob(["v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"]),
  ),
};
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (_: string, x: { op: string; args: { path: string } }) =>
      x.op === "runnerSnapshot"
        ? { head: "base", tree: "initial", patch: "" }
        : x.args.path,
    convertFileSrc: (path: string) => urls[path],
  },
});
const chat = newChat("main");
const messages: Message[] = [
  {
    text,
    state: "done",
    role: "assistant",
    thread: chat.id,
    author: "Codex",
    id: "a",
    events: [],
    attachments: [],
    at: 1,
    branch: "main",
  },
];
function Fixture() {
  const [, draw] = useState(0),
    [chosen, set] = useState("");
  const save = () => draw((n) => n + 1);
  const apply = (s: string) => {
    chat.draft = s;
    save();
  };
  return (
    <section
      style={{
        height: "100vh",
        overflow: "auto",
        padding: "20px",
        maxWidth: 820,
      }}
    >
      <ResponseText text={text} root="root" preview={() => {}} apply={apply} />
      <Suggestions
        text={text}
        chat={chat}
        save={save}
        review={() => {}}
        runDevice={(device, action) => set(device + " / " + action)}
        suggestWorkspace={set}
      />
      <output>{chosen}</output>
      <Composer
        chat={chat}
        refresh={save}
        next={nextSuggestion(messages, chat.id)}
        preview={() => {}}
        send={() => {
          throw Error("Unexpected send");
        }}
        branch="main"
      />
    </section>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);

Object.assign(window, {
  serverHeaders,
  VERSION,
  async recover(delivered = false) {
    const message = {
      id: "runner-test",
      role: "assistant",
      branch: "main",
      thread: "t",
      text: "full local context",
      runnerOrigin: {
        url: "http://127.0.0.1",
        project: "project",
        keyId: "mine",
      },
      state: "interrupted",
      attachments: [],
      events: [{ type: "tool", text: "tool", detail: "preserved" }],
    } as unknown as Message;
    let published = 0;
    const ws = {
      client: {
        config: { url: "http://127.0.0.1", key: "test", projectId: "project" },
      },
      queuedMessages: new Map(),
      session: { keyId: "mine" },
      canRecover: Workspace.prototype.canRecover,
      finishInvestigation: Reflect.get(
        Workspace.prototype,
        "finishInvestigation",
      ),
      isPrivate: Reflect.get(Workspace.prototype, "isPrivate"),
      p: { messages: [message], chats: [{ id: message.thread }] },
      save() {},
      publish() {
        published++;
      },
    };
    Reflect.get(Workspace.prototype, "applyEvent").call(
      ws,
      { ...ws.client, profile: { deviceId: "device" } },
      {
        kind: "message",
        thread: "t",
        branch: "main",
        keyId: "mine",
        deviceId: "device",
        payload: {
          id: message.id,
          state: "interrupted",
          role: "assistant",
          text: "truncated",
          events: [],
          files: [],
        },
      },
    );
    if (
      !("senderKey" in message) ||
      message.text !== "full local context" ||
      message.events[0]?.detail !== "preserved"
    )
      throw Error("Echo overwrote local history");
    if (delivered) {
      const res = await runRemote(
        {
          config: ws.client.config,
          device: { id: "test", name: "Mac", platform: "darwin / arm64" },
          action: "Build",
          review: { head: "base", tree: "initial", count: 0 },
        } as Target,
        "root",
        message,
        { id: message.id, history: [], readOnly: false },
        new AbortController().signal,
        (row) => message.events.push(row),
        async () => {
          if (!message.runnerOrigin) throw Error("Missing recovery pointer");
          if (document.body.dataset.failSave) throw Error("Save failed");
        },
      );
      message.state = res.error ? "failed" : "done";
      const applied = message.events.some(
        (e) => e.text === "Changes are ready to playtest here",
      );
      if (applied === !!res.error)
        throw Error("Only successful builds can apply a patch");
    }
    const recover = () =>
      Workspace.prototype.recoverJob.call(ws as unknown as Workspace, message);
    await Promise.all([recover(), recover()]);
    return [message.state, message.attachments.length, published];
  },
});
