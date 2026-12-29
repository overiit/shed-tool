import type { SyncEvent } from "../sync/protocol";
import { Workspace } from "../src/session";
import { addChat, blank, type Message } from "../src/state";
export function modelPeers() {
  const events: SyncEvent[] = [];
  const peer = (nickname: string) => {
    const ws = new Workspace(
      "root",
      blank(),
      () => {},
      () => {},
    );
    ws.save = () => {};
    ws.client = {
      config: { projectId: "test" },
      profile: { nickname, deviceId: nickname },
      publish: async (
        kind: string,
        payload: unknown,
        location: { branch: string; thread: string },
      ) => {
        const seq = events.length + 1;
        const id = "event-" + seq;
        events.push(
          JSON.parse(
            JSON.stringify({
              ...location,
              seq,
              id,
              nickname,
              deviceId: nickname,
              keyId: nickname,
              kind,
              payload,
              created: Date.now(),
            }),
          ),
        );
        return id;
      },
    } as unknown as NonNullable<Workspace["client"]>;
    return ws;
  };
  const alice = peer("Alice"),
    bob = peer("Bob");
  const chat = addChat(alice.p, "main");
  const source: Message = {
    id: "model",
    thread: chat.id,
    branch: "main",
    author: "Alice",
    role: "user",
    at: Date.now(),
    text: "Review this",
    events: [],
    attachments: [],
  };
  alice.p.messages.push(source);
  alice["publish"](source);
  return { alice, bob, chat, source, events };
}
