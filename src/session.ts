import { listen } from "@tauri-apps/api/event";
import {
  SyncClient,
  type Config,
  type Session,
  type SyncEvent,
  type Presence,
} from "../sync/client";
import { MessageStream } from "../sync/stream";
import { desktopEvent } from "../sync/protocol";
import { asset, call, git, contextFile, readAttachment } from "./native";
import {
  type Project,
  type Message,
  type Entry,
  type EventLine,
  type Chat,
  upsert,
  newChat,
  store,
  providers,
  uuid,
} from "./state";
import type { Attachment } from "./media";
import { localFile } from "./files";

type Job = {
  message: Message;
  stop: boolean;
  complete: Promise<void>;
  started: boolean;
};
type Upload = {
  name: string;
  source?: string;
  hash?: string;
  mime?: string;
  folder?: boolean;
  mark?: Attachment["mark"];
};
type RemoteRow = {
  attachments: Attachment[];
  incoming?: { projectId?: string; files: Upload[] };
};
type SharedMessage = Message &
  RemoteRow & { sharedProject?: string; sharedId?: string; senderKey?: string };
export class Workspace {
  client?: SyncClient;
  session?: Session;
  peers: Presence[] = [];
  status = "Local";
  jobs = new Map<string, Job>();
  private pending = Promise.resolve();
  private writeTimer = 0;
  constructor(
    public key: string,
    public p: Project,
    public render: () => void,
    public notify: (s: string) => void,
  ) {}
  save = () => {
    this.render();
    if (!this.writeTimer)
      this.writeTimer = window.setTimeout(() => this.flush(), 150);
  };
  flush = () => {
    clearTimeout(this.writeTimer);
    this.writeTimer = 0;
    return store(this.key, this.p).catch((e) =>
      this.notify("Unable to save workspace: " + e),
    );
  };
  private opening?: SyncClient;
  private media = new WeakMap<File, string>();
  private stream = new MessageStream();
  connect = async (config: Config) => {
    let status = "Connecting";
    const client = new SyncClient(config, {
      onEvents: (events) => this.receive(client, events),
      onPeers: (peers) => {
        if (this.client === client) {
          this.peers = peers;
          this.render();
        }
      },
      onStatus: (s) => {
        status = s;
        if (this.client === client) {
          this.status = s;
          this.render();
        }
      },
    });
    this.opening?.stop();
    this.opening = client;
    try {
      const sameProject =
        config.projectId && config.projectId === this.p.config?.projectId;
      const session = await client.start(sameProject ? this.p.lastSeq : 0);
      if (this.opening !== client) return;
      this.client?.stop();
      this.media = new WeakMap();
      this.stream = new MessageStream();
      this.client = client;
      this.status = status;
      if (!sameProject) this.p.lastSeq = 0;
      this.p.config = { ...client.config };
      this.session = session;
      for (const row of [...this.p.messages, ...this.p.entries])
        this.restoreMedia(client, row);
      this.save();
    } catch (e) {
      if (this.opening === client) {
        if (!this.client && this.p.config) {
          this.status = status;
          this.render();
        }
        client.stop();
        throw e;
      }
    } finally {
      if (this.opening === client) this.opening = undefined;
    }
  };
  disconnect = () => {
    this.opening?.stop();
    this.opening = undefined;
    this.client?.stop();
    this.client = undefined;
    this.p.config = undefined;
    this.peers = [];
    this.session = undefined;
    this.status = "Local";
    this.save();
  };
  private async receive(client: SyncClient, events: SyncEvent[]) {
    for (const e of events) {
      if (this.client !== client) return;
      if (e.seq <= this.p.lastSeq) continue;
      if (e.kind === "message" || e.kind === "entry") {
        if (desktopEvent(e)) this.applyEvent(client, e);
        else this.notify("Skipped invalid sync update " + e.seq);
      }
      if (this.client !== client) return;
      this.p.lastSeq = e.seq;
      this.save();
    }
  }
  private applyEvent(client: SyncClient, e: SyncEvent) {
    const v = e.payload;
    const mine =
      e.deviceId === client.profile.deviceId && e.keyId === this.session?.keyId;
    const incoming = v.files.length
      ? { projectId: client.config.projectId, files: v.files as Upload[] }
      : undefined;
    let target: RemoteRow;
    if (e.kind === "message" && e.thread) {
      const prior: SharedMessage | undefined = this.p.messages.find(
        (m) => m.id === v.id,
      );
      if (prior) {
        if (
          prior.thread !== e.thread ||
          prior.role !== v.role ||
          prior.branch !== e.branch
        )
          return;
        if (
          prior.senderKey &&
          prior.senderKey !== e.keyId &&
          prior.sharedProject === client.config.projectId
        )
          return;
        if (mine && (prior.state !== "interrupted" || v.state === "working"))
          return;
        if (prior.state === "done" && v.state === "working") return;
        if (v.append) {
          prior.text += v.text;
          prior.events = prior.events.concat(v.events);
          prior.state = v.state;
          return;
        }
      }
      if (!this.p.chats.some((c) => c.id === e.thread))
        this.p.chats.push({
          ...newChat(e.branch),
          id: e.thread,
          title: v.title,
        });
      const row: SharedMessage = {
        id: v.id,
        thread: e.thread,
        branch: e.branch,
        role: v.role,
        text: v.text,
        author: v.role === "assistant" ? v.author || "Agent" : e.nickname,
        parent: v.parent,
        state: v.state,
        at: v.at ?? e.created,
        events: v.events,
        attachments: [],
        sharedProject: client.config.projectId,
        sharedId: v.id,
        senderKey: e.keyId,
        incoming,
      };
      const next = prior
        ? -1
        : this.p.messages.findIndex(
            (m) => m.thread === e.thread && m.at > row.at,
          );
      if (next < 0) upsert(this.p.messages, row);
      else this.p.messages.splice(next, 0, row);
      target = prior || row;
    } else {
      const prior = this.p.entries.find((x) => x.id === v.id);
      if (
        prior &&
        (prior.type !== v.type ||
          prior.updated > v.updated ||
          (prior.updated === v.updated && mine))
      )
        return;
      const row: Entry & RemoteRow = {
        id: v.id,
        type: v.type,
        title: v.title,
        body: v.body,
        updated: v.updated,
        deleted: !!v.deleted,
        stage: v.stage,
        branch: v.branch,
        path: v.path,
        thread: v.thread,
        attachments: [],
        incoming,
      };
      upsert(this.p.entries, row);
      target = prior || row;
    }
    this.restoreMedia(client, target);
  }
  waitingForMedia = (thread: string) =>
    this.p.messages.some(
      (m: SharedMessage) => m.thread === thread && !!m.incoming,
    );
  private restoreMedia(client: SyncClient, row: RemoteRow) {
    const batch = row.incoming;
    if (!batch || batch.projectId !== client.config.projectId) return;
    const files: Attachment[] = [];
    let remaining = batch.files.length;
    const current = () => this.client === client && row.incoming === batch;
    batch.files.forEach(async (f, index) => {
      if (f.hash) {
        try {
          const data = await client.retrieve(f.hash);
          if (!current()) return;
          const type =
            f.mime && /^(image|audio|video|model)\/[a-z0-9.+-]+$/i.test(f.mime)
              ? f.mime
              : data.type;
          const file = new File([data], f.name, { type });
          this.media.set(file, f.hash);
          files[index] = { ...localFile(file), source: f.source, mark: f.mark };
        } catch {
          if (current())
            this.notify("Unable to load " + f.name + ". Reconnect to retry.");
          return;
        }
      } else
        files[index] = {
          name: f.name,
          url: "",
          folder: true,
          source: f.source,
        };
      if (!current()) return;
      row.attachments = files.filter(Boolean);
      if (!--remaining) delete row.incoming;
      this.save();
    });
  }
  private async upload(client: SyncClient, a: Attachment): Promise<Upload> {
    const file: Upload = {
      name: a.name,
      mark: a.mark,
      folder: a.folder,
      source: a.source,
    };
    if (a.folder) return { ...file, source: a.source };
    const cached = a.file && this.media.get(a.file);
    if (cached) return { ...file, mime: a.file?.type, hash: cached };
    const blob = await readAttachment(a);
    const { id } = await client.upload(blob);
    if (a.file && this.client === client) this.media.set(a.file, id);
    return { ...file, hash: id, mime: blob.type };
  }
  private publish(row: Entry | SharedMessage) {
    const client =
      this.client ??
      (this.p.config?.projectId &&
      this.p.config.projectId === this.opening?.config.projectId
        ? this.opening
        : undefined);
    if (!client) return;
    const share = (item: Entry | SharedMessage) => {
      const title =
        "role" in item
          ? this.p.chats.find((x) => x.id === item.thread)?.title || "Chat"
          : item.title;
      const delta = "role" in item ? this.stream.capture(item) : undefined;
      const copy = structuredClone({
        ...item,
        ...delta?.payload,
        attachments: undefined,
        checkpoint: undefined,
        sharedProject: undefined,
        sharedId: undefined,
        senderKey: undefined,
        incoming: undefined,
      });
      const attachments = item.attachments.slice();
      for (const file of delta?.extra || [])
        attachments.push({ name: file.name, file, url: "" });
      return async (historical = false) => {
        if (this.client !== client)
          throw Error("Server changed before sync finished.");
        if (
          historical &&
          "role" in item &&
          item.sharedProject === client.config.projectId &&
          item.sharedId === item.id
        )
          return;
        const files: Upload[] = [];
        for (const a of attachments) files.push(await this.upload(client, a));
        await client.publish(
          "role" in copy ? "message" : "entry",
          { ...copy, title, files },
          {
            branch: copy.branch || "project",
            thread: copy.thread || undefined,
          },
        );
        if ("role" in item && "state" in copy && copy.state === "working")
          return;
        if ("role" in item) {
          item.sharedProject = client.config.projectId;
          item.sharedId = item.id;
          item.senderKey = this.session?.keyId;
          this.save();
        }
      };
    };
    const history =
      "type" in row && row.type === "handoff" && row.thread
        ? this.p.messages.filter((m) => m.thread === row.thread).map(share)
        : [];
    const send = share(row);
    this.pending = this.pending
      .then(async () => {
        if (this.opening === client) await client.start();
        for (const prior of history) await prior(true);
        await send();
      })
      .catch((e) => this.notify("Sync failed: " + e));
  }
  edit = (row: Entry) => {
    row.updated = Date.now();
    upsert(this.p.entries, row);
    this.publish(row);
    this.save();
  };
  comment = (
    chat: Chat,
    parent: string,
    text: string,
    attachments: Attachment[] = [],
  ) => {
    const m: Message = {
      id: uuid(),
      role: "comment",
      branch: chat.branch,
      thread: chat.id,
      parent,
      text,
      at: Date.now(),
      author: this.client?.profile.nickname || "You",
      events: [],
      attachments,
    };
    this.p.messages.push(m);
    this.publish(m);
    this.save();
  };
  stop = async (root: string) => {
    const job = this.jobs.get(root);
    if (!job) return;
    job.stop = true;
    for (let n = 0; job.started && n < 20 && this.jobs.get(root) === job; n++) {
      if (
        (await call("agent", root, "cancel", { id: job.message.id })).cancelled
      )
        break;
      await Promise.race([
        job.complete,
        new Promise((resolve) => setTimeout(resolve, 60)),
      ]);
    }
    await job.complete;
  };
  async send(root: string, c: Chat, continuing = false) {
    if (this.waitingForMedia(c.id))
      throw Error(
        "Chat attachments are still downloading. Check Team sync before continuing.",
      );
    if (this.jobs.has(root))
      throw Error("An agent is already using this workspace");
    if (!continuing && !c.draft.trim() && !c.attachments.length) return;
    const prior = this.p.messages.filter(
      (m) => m.thread === c.id && m.role !== "comment",
    );
    const at = Date.now(),
      thread = c.id,
      branch = c.branch,
      agent = c.agent,
      choice = c.choices[agent];
    const user: Message = {
      id: uuid(),
      thread,
      branch,
      role: "user",
      text: continuing
        ? "Continue the interrupted work from the latest state. Inspect current changes before editing."
        : c.draft.trim() || "Review the attachments.",
      at,
      author: this.client?.profile.nickname || "You",
      attachments: continuing ? [] : c.attachments,
      events: [],
    };
    if (!continuing) {
      c.draft = "";
      c.attachments = [];
    }
    if (c.title === "New chat") c.title = user.text.slice(0, 55);
    const m: Message = {
      ...user,
      id: uuid(),
      role: "assistant",
      at: at + 1,
      author: providers[agent],
      attachments: [],
      text: "",
      state: "working",
      events: [],
    };
    this.p.messages.push(user, m);
    this.publish(user);
    this.publish(m);
    const job: Job = {
      message: m,
      stop: false,
      complete: Promise.resolve(),
      started: false,
    };
    this.jobs.set(root, job);
    this.save();
    job.complete = this.run(root, job, user, prior, {
      provider: agent ? "claude" : "codex",
      ...choice,
      subagents: c.delegate,
      readOnly: c.readonly,
    });
    await job.complete;
  }
  private async run(
    root: string,
    job: Job,
    user: Message,
    prior: Message[],
    options: {
      readOnly: boolean;
      provider: string;
      model?: string;
      effort?: string;
      subagents: boolean;
    },
  ) {
    const m = job.message;
    let release: (() => void) | undefined,
      last = 0;
    try {
      const history = await Promise.all(
        prior.map(async (row) => ({
          role: row.role,
          author: row.author,
          text: row.text,
          state: row.state,
          tools: row.events,
          attachments: await Promise.all(row.attachments.map(contextFile)),
        })),
      );
      const docs = this.p.entries.filter((e) => e.type === "doc" && !e.deleted);
      if (docs.length)
        history.unshift({
          role: "user",
          author: "Project knowledge",
          text: docs.map((d) => d.title + "\n" + d.body).join("\n"),
          state: "done",
          tools: [],
          attachments: await Promise.all(
            docs.flatMap((d) => d.attachments).map(contextFile),
          ),
        });
      const attachments = await Promise.all(user.attachments.map(contextFile));
      if (job.stop) return;
      if (!options.readOnly) {
        m.checkpoint = (
          await git(root, "checkpoint", { message: user.text.slice(0, 100) })
        ).id;
        await this.flush();
      }
      release = await listen<EventLine>("agent", ({ payload: e }) => {
        if (e.id !== m.id) return;
        if (e.type === "text") m.text += e.text;
        else m.events.push(e);
        if (Date.now() - last > 1200) {
          last = Date.now();
          this.publish(m);
        }
        this.save();
      });
      if (job.stop) return;
      job.started = true;
      const result = await call("agent", root, "run", {
        ...options,
        id: m.id,
        history,
        prompt: user.text,
        attachments,
      });
      release();
      release = undefined;
      job.started = false;
      m.text = result.text || m.text;
      for (const file of result.media ?? []) {
        try {
          const path = await call<string>("assets", root, "media", {
            path: file,
          });
          m.attachments.push(asset(root, path));
        } catch (e) {
          m.events.push({ id: m.id, type: "error", text: String(e) });
        }
      }
      m.state = result.cancelled ? "interrupted" : "done";
    } catch (e) {
      m.state = "failed";
      m.text += "\n" + String(e);
      this.notify(String(e));
    } finally {
      release?.();
      if (job.stop || m.state === "working") m.state = "interrupted";
      this.jobs.delete(root);
      this.publish(m);
      this.save();
      await this.flush();
    }
  }
}
