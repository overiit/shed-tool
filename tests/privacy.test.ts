import { expect, test } from "bun:test";
import { chipsForThread } from "../src/context";
import { Workspace } from "../src/session";
import { addChat, blank, entry, type Message } from "../src/state";

test("private messages never enter the sync stream or upload queue", async () => {
  const project = blank();
  const privateChat = addChat(project, "main");
  privateChat.privateChat = true;
  const team = addChat(project, "main");
  const ws = new Workspace(
    "root",
    project,
    () => {},
    () => {},
  );
  ws.save = () => {};
  const sent: unknown[] = [];
  ws.client = {
    config: { projectId: "test" },
    profile: { deviceId: "device", nickname: "Me" },
    publish: async (...args: unknown[]) => {
      sent.push(args);
      return "event";
    },
    upload: async () => {
      sent.push("unexpected upload");
      return { id: "data" };
    },
  } as unknown as NonNullable<Workspace["client"]>;
  const secret: Message = {
    id: "answer",
    role: "assistant",
    branch: "main",
    thread: privateChat.id,
    text: "Private answer",
    at: Date.now(),
    author: "Agent",
    state: "working",
    events: [{ id: "op", text: "private tool", type: "tool" }],
    attachments: [
      {
        name: "notes.txt",
        url: "",
        file: new File(["Private data"], "notes.txt"),
      },
    ],
  };
  project.messages.push(secret);
  ws["publish"](secret);
  secret.state = "done";
  ws["publish"](secret);
  ws.comment(privateChat, secret.id, "Private comment");
  expect(ws.comment(team, secret.id, "Comment on private thread")).toBe(false);
  expect(project.messages).toHaveLength(2);
  const transfer = chipsForThread(privateChat, [secret]);
  expect(transfer.every((file) => file.privateChat)).toBe(true);
  ws.edit({ ...entry("handoff", "Private note"), thread: privateChat.id });
  ws.edit({ ...entry("doc", "Private context"), attachments: transfer });
  expect(project.entries).toHaveLength(0);
  expect(ws.localEntries()).toHaveLength(0);
  await expect(ws.send("root", privateChat, false, "build")).rejects.toThrow(
    "only on this device",
  );
  team.attachments = transfer;
  await expect(ws.send("root", team)).rejects.toThrow("private attachments");
  await ws["pending"];
  expect(sent).toHaveLength(0);
  project.chats.splice(project.chats.indexOf(privateChat), 1);
  ws["publish"](secret);
  ws["publish"]({ ...secret, thread: team.id, privateChat: true });
  project.messages.push({
    ...secret,
    id: "public-message",
    thread: team.id,
    text: "Public message",
    attachments: [],
  });
  expect(ws.comment(team, "public-message", "Shared note")).toBe(true);
  await ws["pending"];
  expect(sent).toHaveLength(1);
  expect(JSON.stringify(sent)).not.toContain("Private");
});
