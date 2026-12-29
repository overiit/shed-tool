import { pinsFor, noteMark } from "../src/pins";
import { modelPeers } from "./model-peers";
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

test("object notes sync both ways without redistributing the model or private drafts", async () => {
  const { alice, bob, chat, source, events } = modelPeers();
  const object = { label: "Cup #3", path: "scene/0/2", digest: "1".repeat(64) };
  const pin = { image: 0, name: "counter.glb", object };
  const note = alice.postComment(chat, source.id, "Adjust base", [], { pin });
  if (!note) throw Error("Note missing");
  await alice["pending"];
  expect(events).toHaveLength(2);
  await bob["receive"](bob.client!, events);
  const view = { thread: chat.id, parent: source.id, ...pin };
  const shared = bob.p.chats.find((c) => c.id === chat.id)!;
  const [entry] = pinsFor(bob.p.messages, view);
  expect(entry.point).toEqual(pin);
  expect(entry.row.text).toBe("Adjust base");
  expect(shared.attachments).toHaveLength(0);
  bob.postComment(shared, note.id, "Keep the rim.");
  bob.postComment(shared, note.id, "Marked done", [], { resolved: true });
  await bob["pending"];
  await alice["receive"](alice.client!, events);
  const [review] = pinsFor(alice.p.messages, view);
  expect(review.done).toBe(true);
  expect(review.replies[0].author).toBe("Bob");
  expect(chat.attachments).toHaveLength(0);
  const secret = addChat(alice.p, "main");
  secret.privateChat = true;
  const model = {
    name: pin.name,
    url: "",
    file: new File(["private"], pin.name),
  };
  alice.p.messages.push({
    ...source,
    id: "private",
    thread: secret.id,
    attachments: [model],
  });
  const hidden = alice.postComment(secret, "private", "Private note", [], {
    pin,
  });
  if (!hidden) throw Error("Private note missing");
  alice.postComment(secret, hidden.id, "Private reply");
  const chips = chipsForThread(secret, [
    {
      ...hidden,
      attachments: [{ ...model, mark: noteMark(pin, hidden.text) }],
    },
  ]);
  expect(chips.every((a) => a.privateChat)).toBe(true);
  expect(await chips[0].file!.text()).toContain(object.path);
  expect(alice.postComment(chat, source.id, "Forward", chips)).toBe(false);
  await alice["pending"];
  expect(events).toHaveLength(4);
  expect(JSON.stringify(events)).not.toContain("Private");
});
