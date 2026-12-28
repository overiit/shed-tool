import { MAX_EVENT, MAX_FILE } from "./protocol";

type Activity = {
  callId?: string;
  exitCode?: number;
  id: string;
  type: string;
  text: string;
  path?: string;
  usage?: unknown;
  status?: string;
};
type Message = {
  text: string;
  events: Activity[];
  state?: string;
  role: string;
};
type Position = { text: number; count: number };

export class MessageStream {
  private positions = new WeakMap<Message, Position>();
  capture(item: Message) {
    const working = item.role === "assistant" && item.state === "working";
    const offset = working ? this.positions.get(item) : undefined;
    if (working)
      this.positions.set(item, {
        text: item.text.length,
        count: item.events.length,
      });
    else this.positions.delete(item);
    const append = offset ? true : undefined;
    const text = item.text.slice(offset?.text);
    const events = item.events
      .slice(offset?.count)
      .map(({ id, type, text, usage, status, callId, exitCode }) => ({
        callId,
        exitCode,
        id,
        type,
        text: publicActivity(text),
        usage,
        status,
      }));
    const encoded = JSON.stringify({ text, events });
    if (new Blob([encoded]).size < MAX_EVENT * 0.75)
      return { payload: { text, events, append }, extra: [] };
    const extra: File[] = [];
    if (!working) {
      const archive = new Blob([encoded], { type: "application/json" });
      for (let i = 0; i < archive.size; i += MAX_FILE) {
        const part =
          archive.size > MAX_FILE ? ".part" + (1 + i / MAX_FILE) : "";
        extra.push(
          new File([archive.slice(i, i + MAX_FILE)], "transcript.json" + part, {
            type: "application/json",
          }),
        );
      }
    }
    return {
      payload: {
        text:
          text.slice(0, 64000) +
          (working
            ? "\n[Activity abbreviated]"
            : "\n[Full transcript attached]"),
        events: events.slice(-48).map((e) => ({
          id: e.id?.slice(0, 128),
          type: e.type?.slice(0, 64),
          text: e.text.slice(0, 320),
        })),
        append,
      },
      extra,
    };
  }
}

function publicActivity(text: string) {
  return text.replace(
    /(^|[\s"'=(])(?:[a-z]:|\/(?:mnt\/)?[a-z])?[\\/]+(?:Users|home)[\\/]+(?:[^\\/\s"';&|]+(?: [^\\/\s"';&|]+)+(?=\\)|[^\\/\s"';&|]+)([\\/]+)?/gi,
    (_, start, sep) => start + (sep ? "~/" : "~"),
  );
}
