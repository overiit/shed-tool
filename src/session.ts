import {
  goalCommand,
  goalPrompt,
  nextGoalTurn,
  readGoalReport,
  waitForTurn,
  type Goal,
} from "./goal";
import { treeKey } from "./workspace-branches";
import { readFeedback } from "./feedback";
import {
  noReview,
  restrictedEntry,
  rememberText,
  forgetText,
  reviewFlags,
  clearPending,
} from "./edit-review";
import { rememberName } from "./projects";
import {
  activityFor,
  beginActivity,
  markSeen,
  noteUpdate,
  activityScope,
} from "./catchup";
import { inventory } from "./SharedWorkspaces";
import { listen } from "@tauri-apps/api/event";
import {
  cancelRunner,
  recordCancellation,
  recoverRunner,
  runRemote,
  resultFiles,
  type Target,
} from "./runner-client";
import { researchRequest, readProposals, inPool } from "./investigation";
import { runnerCall, type Device } from "../sync/runner-api";
import { allowed } from "../sync/runner-scope";
import {
  SyncClient,
  linkIdentity,
  sameLink,
  type Config,
  type Session,
  type SyncEvent,
  type Presence,
} from "../sync/client";
import { MessageStream } from "../sync/stream";
import {
  contentKind,
  desktopEvent,
  MAX_FILE,
  isText,
  validEvent,
} from "../sync/protocol";
import { finishTurn } from "./turn-commit";
import {
  type Repo,
  asset,
  call,
  git,
  AgentFiles,
  readAttachment,
} from "./native";
import {
  type Project,
  type Message,
  type Entry,
  type EventLine,
  type Chat,
  type QueuedPrompt,
  upsert,
  nameChat,
  newChat,
  store,
  providers,
  uuid,
} from "./state";
import type { Attachment } from "./media";
import { localFile } from "./files";
import { withPrompts } from "./prompts";
import { readPin, legacyTime, localNote } from "./pins";

type TurnOptions = {
  readOnly: boolean;
  investigation: boolean;
  concepts: boolean;
  captureGame: boolean;
  commitTurn: boolean;
  provider: string;
  model?: string;
  effort?: string;
  specialist?: import("./choices").Choice;
  subagents: boolean;
};

type Job = {
  remote?: Target;
  preparation: AbortController;
  message: Message;
  stop: boolean;
  complete: Promise<void>;
  started: boolean;
};
type Upload = {
  position?: number;
  name: string;
  source?: string;
  hash?: string;
  mime?: string;
  folder?: boolean;
  mark?: Attachment["mark"];
};
type RemoteRow = {
  attachments: Attachment[];
  incoming?: {
    projectId?: string;
    files: Upload[];
    received?: number[];
    skipped?: boolean;
  };
};
type Downloaded = Attachment & { sharedIndex?: number; originalSlot?: number };
const sharedPosition = (a: Downloaded) =>
  a.sharedIndex ?? Number.MAX_SAFE_INTEGER;
const pendingFiles = ({ incoming }: RemoteRow) =>
  incoming?.files.filter((_, index) => !incoming.received?.includes(index)) ??
  [];
type SharedMessage = Message &
  RemoteRow & { sharedProject?: string; sharedId?: string; senderKey?: string };
const collaborative = (row: Entry) =>
  row.type === "task" || row.type === "doc" || row.type === "license";
export class Workspace {
  usageRevision = 0;
  private reviewing(
    project: string | undefined,
    id: string,
    revision?: string,
  ) {
    return project && revision
      ? this.p.entries.filter(
          (copy) =>
            copy.reviewSource === id &&
            copy.reviewPending === revision &&
            (copy.reviewProject ?? copy.sharedProject) === project,
        )
      : [];
  }
  targets = new Map<string, Device>();
  client?: SyncClient;
  session?: Session;
  private caughtUp?: SyncClient;
  get readyToCopy() {
    return (
      !!this.client &&
      this.caughtUp === this.client &&
      this.status === "Connected"
    );
  }
  peers: Presence[] = [];
  status = "Local";
  jobs = new Map<string, Job>();
  results = new Map<string, { root: string; message: Message }>();
  viewing?: string;
  generatingNotes = new Set<string>();
  changedRoots = new Set<string>();
  private pending = Promise.resolve();
  private writeTimer = 0;
  private writing?: Promise<void>;
  saveError = "";
  get unsaved() {
    return !!(this.writeTimer || this.writing || this.saveError);
  }
  constructor(
    public key: string,
    public p: Project,
    public render: () => void,
    public notify: (s: string) => void,
    public readonly id = key,
    private occupied: (root: string) => boolean = () => false,
  ) {}
  save = () => {
    this.render();
    if (!this.writeTimer)
      this.writeTimer = window.setTimeout(() => this.flush(), 150);
  };
  flush = async (strict = false) => {
    clearTimeout(this.writeTimer);
    this.writeTimer = 0;
    const pending = store(this.id, this.p);
    this.writing = pending;
    const previous = this.saveError;
    try {
      await pending;
      if (pending === this.writing) this.saveError = "";
    } catch (error) {
      if (pending === this.writing)
        this.saveError =
          /quota|disk (?:is )?full|full disk|no space|storage limit/i.test(
            String(error),
          )
            ? "Storage is full. Free space on the drive that holds Shed's app data, then retry."
            : "Local save failed. " +
              String(error || "Check available disk space and try again.");
      if (strict) throw error;
    } finally {
      if (pending === this.writing) {
        this.writing = undefined;
        if (previous !== this.saveError) this.render();
      }
    }
  };
  private opening?: SyncClient;
  verifying = false;
  connectionSettled = Promise.resolve();
  get connecting() {
    return !!this.opening;
  }
  private media = new WeakMap<File, string>();
  private failedMedia = new Set<RemoteRow>();
  private queuedMessages = new Map<string, string>();
  private interrupted = new Set<Message>();
  private stream = new MessageStream();
  private recoverQueue(next?: Config) {
    const old = this.p.config;
    if (
      old &&
      next &&
      (old.key === next.key ||
        (!!old.queueId && old.queueId === next.queueId)) &&
      sameLink(old, next) &&
      old.deviceId === next.deviceId
    )
      return;
    for (const row of this.p.entries) {
      if (row.reviewPending) clearPending(row);
      const saved = this.p.deferredEntries?.["id:" + row.id];
      if (saved?.baseline && (row.localOnly || row.awaitingEcho))
        row.baseRevision = saved.revision;
      if (!row.awaitingEcho || row.sharedProject !== old?.projectId) continue;
      row.localOnly = true;
      row.awaitingEcho = false;
      delete row.pendingEvent;
    }
  }
  private rejectEntry(eventId: string) {
    for (const copy of this.p.entries)
      if (copy.reviewEvent === eventId) {
        clearPending(copy);
        this.save();
      }
    const row = this.p.entries.find((e) => e.pendingEvent === eventId);
    if (!row) return;
    row.localOnly = true;
    row.awaitingEcho = false;
    delete row.pendingEvent;
    if (this.client) this.reconcile(this.client);
    this.save();
  }
  connect = async (
    config: Config,
    requireOnline = false,
    checks?: {
      account?: Session;
      beforeSync?: (session: Session) => Promise<void>;
    },
  ) => {
    if (this.verifying || (requireOnline && this.opening))
      throw Error("Wait for the current sign-in to finish.");
    if (requireOnline && this.jobs.size)
      throw Error(
        this.p.config
          ? "Finish active jobs before changing the project sign-in."
          : "Finish active jobs before linking this project so local work stays private.",
      );
    let status = "Connecting";
    let activate!: () => void;
    const installed = new Promise<void>((ready) => (activate = ready));
    const client = new SyncClient(config, {
      beforeSync: async (session) => {
        await checks?.beforeSync?.(session);
        if (this.jobs.size)
          throw Error(
            "Finish active jobs before changing the project sign-in.",
          );
      },
      onRejected: (eventId) => {
        if (client !== this.client) return;
        if (!eventId) this.media = new WeakMap();
        else {
          this.rejectEntry(eventId);
          for (const [id, pending] of this.queuedMessages)
            if (pending === eventId) this.queuedMessages.delete(id);
        }
      },
      onCaughtUp: () => {
        if (this.client !== client) return;
        if (
          this.p.config &&
          !this.p.config.serverId &&
          client.config.serverId
        ) {
          this.p.config.serverId = client.config.serverId;
          this.p.previousLink = linkIdentity(client.config);
          this.save();
        }
        if (!activityFor(this.p)?.ready) {
          markSeen(this.p);
          this.save();
        }
        if (this.caughtUp !== client && this.client === client) {
          this.caughtUp = client;
          this.render();
        }
        this.reconcile(client);
        this.reportInterruptions(client);
      },
      onRecovered: () => {
        if (this.client !== client) return;
        const failed = Array.from(this.failedMedia);
        this.failedMedia.clear();
        for (const row of failed) this.restoreMedia(client, row);
      },
      onEvents: async (events) => {
        await installed;
        await this.receive(client, events);
      },
      onPeers: (peers) => {
        if (this.client === client) {
          this.peers = peers;
          this.render();
        }
      },
      onProjectName: (name) => {
        if (this.client !== client) return;
        try {
          rememberName(client.config, name);
        } catch {
          this.notify("Unable to update recent project names.");
        }
        this.render();
      },
      onStatus: (s) => {
        status = s;
        if (this.client === client) {
          if (!client.connected) this.caughtUp = undefined;
          this.status = s;
          this.render();
        }
      },
    });
    this.opening?.stop();
    this.opening = client;
    this.verifying = requireOnline;
    this.connectionSettled = installed;
    try {
      const priorLink = this.p.config || this.p.previousLink;
      const previousScope = activityScope(priorLink);
      const cursorProject =
        previousScope && previousScope === activityScope(client.config)
          ? this.p.cursorProject || this.p.config?.projectId
          : undefined;
      const session = await client.start(
        cursorProject
          ? Math.min(this.p.lastSeq, this.p.investigationCursor ?? 0)
          : 0,
        cursorProject,
        requireOnline,
        checks?.account,
      );
      if (this.opening !== client) return;
      this.client?.stop();
      this.media = new WeakMap();
      this.failedMedia.clear();
      this.stream = new MessageStream();
      this.queuedMessages.clear();
      this.interrupted = new Set(
        this.p.messages.filter(
          (m) => m.role === "assistant" && m.state === "interrupted",
        ),
      );
      this.targets.clear();
      this.recoverQueue(client.config);
      this.client = client;
      this.status = status;
      if (!this.p.lastSeq || session.project.id !== cursorProject) {
        this.p.lastSeq = 0;
        this.p.investigationCursor = 0;
        this.p.teamTrees = [];
        this.p.entryHeads = {};
        this.p.deferredEntries = {};
      }
      this.p.cursorProject = session.project.id;
      this.p.config = { ...client.config };
      beginActivity(this.p);
      this.p.previousLink = linkIdentity(client.config);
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
      activate();
      if (this.opening === client) {
        this.opening = undefined;
        this.verifying = false;
        this.render();
      }
    }
  };
  stopSync = () => {
    this.opening?.stop();
    this.opening = undefined;
    this.verifying = false;
    this.client?.stop();
    this.client = undefined;
  };
  disconnect = () => {
    this.recoverQueue();
    this.targets.clear();
    this.stopSync();
    const c = this.p.config;
    if (c) this.p.previousLink = linkIdentity(c);
    this.p.config = undefined;
    this.peers = [];
    this.session = undefined;
    this.status = "Local";
    this.save();
  };
  private async receive(client: SyncClient, events: SyncEvent[]) {
    for (const e of events) {
      if (this.client !== client) return;
      if (e.seq <= this.p.lastSeq) {
        if (e.seq <= (this.p.investigationCursor ?? 0)) continue;
        if (
          (e.kind === "proposal" || e.kind === "investigation") &&
          desktopEvent(e)
        )
          this.applyEvent(client, { ...e, kind: contentKind(e.kind) });
        this.p.investigationCursor = e.seq;
        this.save();
        continue;
      }
      let applied: string | undefined;
      let previous: import("./SharedWorkspaces").SharedTree[] | undefined;
      if (e.kind === "workspaces" && validEvent(e) && inventory(e.payload)) {
        previous =
          this.p.teamTrees?.find((i) => i.device === e.deviceId)?.trees ?? [];
        this.p.teamTrees = [
          ...(this.p.teamTrees || []).filter((i) => i.device !== e.deviceId),
          {
            device: e.deviceId,
            nickname: e.nickname,
            trees: e.payload,
            at: e.created,
          },
        ];
      } else if (e.kind === "message-interrupted" && validEvent(e)) {
        const m = this.p.messages.find((m) => m.id === e.payload.id);
        const live = m?.live;
        if (
          m &&
          live &&
          live.id === m.id &&
          live.project === client.config.projectId &&
          live.thread === e.thread &&
          live.branch === e.branch &&
          live.key === e.keyId &&
          live.device === e.deviceId
        ) {
          if (m.state === "working") m.state = "interrupted";
          delete m.live;
        }
      } else if (["message", "entry"].includes(contentKind(e.kind))) {
        if (desktopEvent(e))
          applied = this.applyEvent(client, {
            ...e,
            kind: contentKind(e.kind),
          });
        else this.notify("Skipped invalid sync update " + e.seq);
      }
      if (this.client !== client) return;
      this.p.lastSeq = e.seq;
      this.p.investigationCursor = e.seq;
      if (applied || previous) {
        try {
          const others = previous?.length
            ? this.p.teamTrees?.flatMap((i) =>
                i.device === e.deviceId || i.device === client.profile.deviceId
                  ? []
                  : i.trees,
              )
            : undefined;
          noteUpdate(
            this.p.activity,
            e,
            client.profile.deviceId,
            applied,
            previous,
            others,
          );
        } catch {
          this.notify(
            "Skipped a team activity preview. The shared update was saved.",
          );
        }
      }
      this.save();
    }
  }
  private reportInterruptions(client: SyncClient) {
    if (client !== this.client) return;
    for (const m of this.interrupted) {
      this.interrupted.delete(m);
      const live = m.live;
      if (
        !live?.local ||
        m.state !== "interrupted" ||
        live.id !== m.id ||
        live.thread !== m.thread ||
        live.branch !== m.branch ||
        live.project !== client.config.projectId ||
        live.key !== this.session?.keyId ||
        live.device !== client.profile.deviceId
      )
        continue;
      void client
        .publish(
          "message-interrupted",
          { id: live.id },
          { branch: live.branch, thread: live.thread },
        )
        .catch(() => {
          if (this.client === client)
            this.notify(
              "Could not share the interruption. Reconnect to retry.",
            );
        });
    }
  }
  private applyEvent(client: SyncClient, e: SyncEvent) {
    const v = e.payload;
    const mine =
      e.deviceId === client.profile.deviceId && e.keyId === this.session?.keyId;
    const descriptors: Upload[] = v.files.flatMap(
      (file: Upload & { unavailable?: boolean }, position: number) =>
        file.unavailable ? [] : [{ ...file, position }],
    );
    const unavailable = v.files.length !== descriptors.length;
    const incoming = descriptors.length
      ? { projectId: client.config.projectId, files: descriptors }
      : undefined;
    let target: RemoteRow & { id: string };
    if (e.kind === "message" && e.thread) {
      const prior: SharedMessage | undefined = this.p.messages.find(
        (m) => m.id === v.id,
      );
      const live: Message["live"] =
        v.state === "working" &&
        v.role === "assistant" &&
        e.keyId &&
        client.config.projectId
          ? {
              project: client.config.projectId,
              key: e.keyId,
              device: e.deviceId,
              id: v.id,
              thread: e.thread,
              branch: e.branch,
              local: mine && !!prior && !prior.senderKey,
            }
          : undefined;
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
        if (prior.state === "done" && v.state === "working") return;
        prior.live = live;
        if (mine && live?.local && prior.state === "interrupted")
          this.interrupted.add(prior);
        if (mine && v.state !== "working") {
          const pending = this.queuedMessages.get(v.id);
          if (!pending || pending === e.id) {
            this.queuedMessages.delete(v.id);
            prior.sharedProject = client.config.projectId;
            prior.sharedId = v.id;
            prior.senderKey = e.keyId;
          }
        }
        if (
          mine &&
          (prior.state !== "interrupted" ||
            v.state === "working" ||
            v.state === "interrupted")
        )
          return;
        if (v.append) {
          prior.text += v.text;
          prior.events = prior.events.concat(v.events);
          if (
            v.state !== prior.state ||
            v.events.some((event: EventLine) => event.type === "usage")
          )
            this.usageRevision++;
          prior.state = v.state;
          return;
        }
      }
      if (!this.p.chats.some((c) => c.id === e.thread))
        this.p.chats.push({
          ...newChat(e.branch),
          id: e.thread,
          title: v.title,
          ...(v.investigating === true && {
            investigation: { concepts: false },
            readonly: true,
          }),
        });
      const pin = v.role === "comment" && v.parent ? readPin(v.pin) : undefined;
      const row: SharedMessage = {
        usageSource: "shared",
        live,
        id: v.id,
        thread: e.thread,
        branch: e.branch,
        role: v.role,
        continuation: v.continuation === true,
        text:
          localNote(v.text, pin) +
          (unavailable ? "\n\n[Attachment unavailable]" : ""),
        author: v.role === "assistant" ? v.author || "Agent" : e.nickname,
        parent: v.parent,
        feedback:
          v.role === "comment" && v.parent
            ? readFeedback(v.feedback)
            : undefined,
        pin,
        resolved:
          v.role === "comment" && v.parent && typeof v.resolved === "boolean"
            ? v.resolved
            : undefined,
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
      this.usageRevision++;
      if (next < 0) upsert(this.p.messages, row);
      else this.p.messages.splice(next, 0, row);
      target = prior || row;
    } else {
      let id = v.id;
      let conflict = false;
      const tracked = collaborative(v);
      const revision = v.revision || e.id;
      const current = this.p.entries.find((r) => r.id === id);
      const pending = this.p.deferredEntries?.["id:" + id];
      const accepted = (row?: Entry) => row?.type === "task" && !inPool(row);
      const late = inPool(v) && (accepted(current) || accepted(pending));
      const diverged = (row: Entry & RemoteRow) =>
        row.title !== v.title ||
        row.body !== v.body ||
        !!row.attachments.length ||
        !!row.incoming ||
        !!incoming;
      if (
        late &&
        (!current ||
          current.baseRevision === revision ||
          pending?.revision === revision ||
          !diverged(current))
      )
        return;
      const conflictId = (rev: string) =>
        "conflict-" + client.config.projectId + "-" + rev;
      if (late && this.p.entries.some((row) => row.id === conflictId(revision)))
        return;
      const promotion =
        v.investigation && accepted(v) && !accepted(pending ?? current);
      if (tracked) {
        const heads = (this.p.entryHeads ??= {});
        const head = heads["id:" + id];
        const reviews = mine
          ? this.reviewing(client.config.projectId, id, revision)
          : [];
        if (head === revision) {
          for (const copy of reviews) clearPending(copy, true);
          return;
        }
        if (
          late ||
          (!promotion && head && v.revision && v.baseRevision !== head)
        ) {
          const deferred = this.p.deferredEntries?.["id:" + id];
          if (deferred && !late) {
            const local = this.p.entries.find((r) => r.id === id);
            if (local && local.revision === revision) {
              delete deferred.baseline;
              this.p.entries[this.p.entries.indexOf(local)] = deferred;
              delete this.p.deferredEntries!["id:" + id];
              this.restoreMedia(client, deferred);
            }
          }
          if (v.deleted) {
            if (!this.p.entries.find((r) => r.id === id)?.deleted)
              this.notify("Kept the newer shared version of " + v.title);
            return;
          }
          conflict = true;
          id = late ? conflictId(revision) : conflictId(String(e.seq));
          this.notify("Kept a conflict copy of " + v.title);
        }
        for (const copy of reviews) clearPending(copy, !conflict);
        heads["id:" + id] = revision;
      }
      const prior = this.p.entries.find((x) => x.id === id);
      if (prior && prior.type !== v.type) return;
      if (
        e.deviceId === client.profile.deviceId &&
        !tracked &&
        prior &&
        prior.updated === v.updated
      ) {
        delete prior.pendingEvent;
        prior.awaitingEcho = false;
        prior.localOnly = false;
        return;
      }
      if (tracked && prior) {
        if (prior.revision === revision) {
          delete this.p.deferredEntries?.["id:" + id];
          delete prior.pendingEvent;
          prior.sharedProject = client.config.projectId;
          prior.localOnly = false;
          prior.awaitingEcho = false;
          return;
        }
      }
      if (
        !tracked &&
        prior &&
        (prior.updated > v.updated || (prior.updated === v.updated && mine))
      )
        return;
      const row: Entry & RemoteRow = {
        id,
        pendingEvent: undefined,
        awaitingEcho: false,
        revision: tracked ? revision : undefined,
        sharedProject: client.config.projectId,
        localOnly: false,
        baseRevision: v.baseRevision,
        type: v.type,
        title: v.title + (conflict ? " (conflict copy)" : ""),
        body: v.body,
        updated: v.updated,
        deleted: !conflict && !!v.deleted,
        stage: v.stage,
        investigation: v.investigation,
        ideaIds: v.ideaIds ?? prior?.ideaIds,
        evidenceIds: v.evidenceIds ?? prior?.evidenceIds,
        parentSuggestion: v.parentSuggestion,
        creator:
          v.type === "task"
            ? prior?.creator && prior.creator !== "You"
              ? prior.creator
              : typeof v.creator === "string" && v.creator !== "You"
                ? v.creator
                : e.nickname
            : undefined,
        handoffNote: v.handoffNote,
        actionGroup: v.actionGroup,
        actionTags: v.actionTags,
        branch: v.branch,
        path: v.path,
        thread: v.thread,
        attachments: [],
        incoming,
      };
      Object.assign(
        row,
        reviewFlags(
          this.p,
          row,
          prior,
          conflict
            ? {
                id: v.id,
                project: client.config.projectId,
                base: v.baseRevision,
                revision: this.p.entryHeads?.["id:" + v.id],
              }
            : undefined,
        ),
      );
      if (promotion && prior && inPool(prior)) {
        if (
          prior.revision &&
          prior.revision !== v.baseRevision &&
          !prior.deleted &&
          diverged(prior)
        ) {
          const copy = {
            ...this.entryDraft(prior),
            id: conflictId(prior.revision),
            title: prior.title + " (conflict copy)",
            pendingEvent: undefined,
            awaitingEcho: false,
            localOnly: prior.localOnly || prior.awaitingEcho,
            sharedProject:
              prior.localOnly || prior.awaitingEcho
                ? undefined
                : prior.sharedProject,
          };
          if (!this.p.entries.some((e) => e.id === copy.id)) {
            Object.assign(
              copy,
              reviewFlags(this.p, copy, undefined, {
                id: prior.id,
                project: client.config.projectId,
                base: prior.baseRevision,
                revision,
              }),
            );
            this.p.entries.push(copy);
            this.restoreMedia(client, copy);
            this.notify("Kept a conflict copy of " + prior.title);
          }
        }
        delete this.p.deferredEntries?.["id:" + id];
      } else if (tracked && (prior?.localOnly || prior?.awaitingEcho)) {
        const deferred = (this.p.deferredEntries ??= {});
        deferred["id:" + id] = {
          ...row,
          baseline: mine || prior.baseRevision === revision,
        };
        return prior.baseRevision === revision ? undefined : id;
      }
      if (row.deleted) forgetText(this.p, row.id, prior?.sharedProject);
      else if (prior) rememberText(this.p, prior);
      upsert(this.p.entries, row);
      target = prior || row;
    }
    this.restoreMedia(client, target);
    return target.id;
  }
  private reconcile(client: SyncClient) {
    if (client !== this.client || !this.p.deferredEntries) return;
    let changed = false;
    for (const [key, remote] of Object.entries(this.p.deferredEntries)) {
      const local = this.p.entries.find((row) => row.id === remote.id);
      if (local?.awaitingEcho) continue;
      if (
        local?.localOnly &&
        (remote.baseline || local.baseRevision === remote.revision)
      ) {
        if (local.baseRevision !== remote.revision) {
          local.baseRevision = remote.revision;
          changed = true;
        }
        continue;
      }
      delete this.p.deferredEntries[key];
      changed = true;
      if (!local?.localOnly) continue;
      delete remote.baseline;
      if (!local.deleted) {
        const copy = {
          ...local,
          id: uuid(),
          title: local.title + " (local copy)",
          revision: uuid(),
          baseRevision: undefined,
          sharedProject: undefined,
        };
        Object.assign(
          copy,
          reviewFlags(this.p, copy, undefined, {
            id: local.id,
            project: remote.sharedProject,
            base: local.baseRevision,
            revision: remote.revision,
          }),
        );
        this.p.entries.push(copy);
        this.notify("Kept a local copy of " + local.title);
      } else if (!remote.deleted) {
        this.notify("Kept the newer shared version of " + remote.title);
      }
      if (remote.deleted) forgetText(this.p, local.id, remote.sharedProject);
      Object.assign(local, remote);
      this.restoreMedia(client, local);
    }
    if (changed) this.save();
  }
  waitingForMedia = (thread: string) =>
    this.p.messages.some(
      (m: SharedMessage) => m.thread === thread && !!m.incoming,
    );
  missingCount = (row: Entry) => pendingFiles(row).length;
  entryDraft = (row: Entry & RemoteRow): Entry =>
    ({
      ...row,
      incoming: row.incoming && {
        ...row.incoming,
        received: row.incoming.received?.slice(),
      },
    }) as Entry & RemoteRow;
  pendingMedia = () =>
    [...this.p.messages, ...this.p.entries].flatMap((item) => {
      const row: RemoteRow = item;
      const batch = row.incoming;
      if (!batch || batch.skipped) return [];
      const failed = this.failedMedia.has(row);
      const client = this.client;
      const connected = !!client && batch.projectId === client.config.projectId;
      const label =
        "role" in item
          ? this.p.chats.find((c) => c.id === item.thread)?.title || "Chat"
          : item.title;
      return [
        {
          id: item.id,
          label,
          failed,
          retry:
            connected && failed
              ? () => {
                  if (row.incoming !== batch || client !== this.client) return;
                  this.failedMedia.delete(row);
                  row.incoming = { ...batch };
                  this.restoreMedia(client, row);
                  this.render();
                }
              : undefined,
          skip: () => {
            if (row.incoming !== batch) return;
            this.failedMedia.delete(row);
            if ("role" in item) delete row.incoming;
            else row.incoming = { ...batch, skipped: true };
            this.save();
          },
        },
      ];
    });
  private restoreMedia(client: SyncClient, row: RemoteRow) {
    const batch = row.incoming;
    if (!batch || batch.skipped || batch.projectId !== client.config.projectId)
      return;
    const received = (batch.received ??= []);
    const current = () => this.client === client && row.incoming === batch;
    batch.files.forEach(async (f, index) => {
      if (received.includes(index)) return;
      let attachment: Downloaded;
      if (f.hash) {
        try {
          const data = await client.retrieve(f.hash);
          if (!current() || received.includes(index)) return;
          const type =
            f.mime && /^(image|audio|video|model)\/[a-z0-9.+-]+$/i.test(f.mime)
              ? f.mime
              : data.type;
          const file = new File([data], f.name, { type });
          this.media.set(file, f.hash);
          attachment = { ...localFile(file), source: f.source, mark: f.mark };
        } catch {
          if (
            current() &&
            !received.includes(index) &&
            !this.failedMedia.has(row)
          ) {
            this.failedMedia.add(row);
            this.notify(
              "Attachment unavailable. Retry or continue without it in Team sync.",
            );
            this.render();
          }
          return;
        }
      } else
        attachment = {
          name: f.name,
          url: "",
          folder: true,
          source: f.source,
        };
      if (!current()) return;
      attachment.sharedIndex = index;
      attachment.originalSlot = f.position;
      row.attachments = [...row.attachments, attachment].sort(
        (a, b) => sharedPosition(a) - sharedPosition(b),
      );
      received.push(index);
      if (received.length === batch.files.length) {
        delete row.incoming;
        this.failedMedia.delete(row);
      }
      this.save();
    });
  }
  private async upload(
    client: SyncClient,
    a: Attachment,
  ): Promise<Upload | { unavailable: true }> {
    if (!isText(a.name, 1024)) return { unavailable: true };
    const file: Upload = {
      name: a.name,
      mark: a.mark,
      folder: a.folder,
      source: a.source,
    };
    if (a.folder) return { ...file, source: a.source };
    const cached = a.file && this.media.get(a.file);
    if (cached && client.hasFile(cached))
      return { ...file, mime: a.file?.type, hash: cached };
    const blob = await readAttachment(a).catch(() => undefined);
    if (!blob || blob.size > MAX_FILE) return { unavailable: true };
    const { id } = await client.upload(blob);
    if (a.file && this.client === client) this.media.set(a.file, id);
    return { ...file, hash: id, mime: blob.type };
  }
  private publishingClient() {
    return (
      this.client ??
      (this.p.config?.projectId &&
      this.p.config.projectId === this.opening?.config.projectId
        ? this.opening
        : undefined)
    );
  }
  private publish(row: Entry | SharedMessage) {
    const client = this.publishingClient();
    if (!client) return;
    const revision = "type" in row ? row.revision : undefined;
    const updated = "type" in row ? row.updated : undefined;
    const project = client.config.projectId;
    const currentEntry = () =>
      this.p.entries.find(
        (e) =>
          e.id === row.id &&
          e.sharedProject === project &&
          e.revision === revision &&
          e.updated === updated,
      );
    const share = (item: Entry | SharedMessage) => {
      const title =
        "role" in item
          ? this.p.chats.find((x) => x.id === item.thread)?.title || "Chat"
          : item.title;
      const delta = "role" in item ? this.stream.capture(item) : undefined;
      const copy = structuredClone({
        ...item,
        ...noReview,
        ...delta?.payload,
        ...("role" in item &&
          this.p.chats.find((c) => c.id === item.thread)?.investigation && {
            investigating: true,
          }),
        attachments: undefined,
        runnerOrigin: undefined,
        investigationRequest: undefined,
        usageSource: undefined,
        remoteAction: undefined,
        checkpoint: undefined,
        gitEvent: undefined,
        sharedProject: undefined,
        localOnly: undefined,
        awaitingEcho: undefined,
        pendingEvent: undefined,
        sharedId: undefined,
        senderKey: undefined,
        live: undefined,
        incoming: undefined,
      });
      if ("role" in copy && copy.role === "comment")
        copy.text = legacyTime(copy.pin) + copy.text;
      const attachments: ({ local: Attachment } | { remote: Upload })[] =
        item.attachments.map((local) => ({ local }));
      const batch = (item as RemoteRow).incoming;
      if (batch && batch.projectId === client.config.projectId) {
        batch.files.forEach((f, i) => {
          if (!batch.received?.includes(i))
            attachments.splice(i, 0, { remote: f });
        });
      }
      for (const file of delta?.extra || [])
        attachments.push({ local: { name: file.name, file, url: "" } });
      const kind =
        "role" in item
          ? copy.investigating
            ? "investigation"
            : "message"
          : inPool(item)
            ? "proposal"
            : "entry";
      return async (historical = false) => {
        if (this.client !== client)
          throw Error("Server changed before sync finished.");
        if (
          historical &&
          "role" in item &&
          ((item.sharedProject === client.config.projectId &&
            item.sharedId === item.id) ||
            this.queuedMessages.has(item.id))
        )
          return;
        const files: (Upload | { unavailable: true })[] = [];
        for (const a of attachments.slice(
          0,
          attachments.length > 128 ? 127 : 128,
        ))
          files.push(
            "local" in a ? await this.upload(client, a.local) : a.remote,
          );
        if (attachments.length > 128) files.push({ unavailable: true });
        if (files.some((f) => "unavailable" in f))
          this.notify("Sharing without unavailable or oversized attachments.");
        const eventId = await client.publish(
          kind,
          { ...copy, title, files },
          {
            branch: copy.branch || "project",
            thread: copy.thread || undefined,
          },
        );
        if (client === this.client && revision)
          for (const copy of this.reviewing(project, item.id, revision)) {
            copy.reviewEvent = eventId;
            this.save();
          }
        const current = "type" in item && currentEntry();
        if (current && current.awaitingEcho && this.client === client) {
          current.pendingEvent = eventId;
          this.save();
        }
        if ("role" in item && "state" in copy && copy.state === "working")
          return;
        if ("role" in item && client === this.client)
          this.queuedMessages.set(item.id, eventId);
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
      .catch((e) => {
        if ("type" in row) {
          for (const copy of this.reviewing(project, row.id, revision)) {
            clearPending(copy);
            this.save();
          }
          const current = currentEntry();
          if (current) {
            current.localOnly = true;
            current.awaitingEcho = false;
            if (client === this.client) this.reconcile(client);
            this.save();
          }
        }
        this.notify("Sync failed: " + e);
      });
  }
  localEntries = () =>
    this.p.entries.filter(
      (e) =>
        e.type !== "handoff" &&
        !restrictedEntry(e, this.p) &&
        (!e.reviewProject || e.reviewProject === this.p.config?.projectId) &&
        (!e.deleted || !!e.sharedProject) &&
        (!e.sharedProject ||
          (e.localOnly && e.sharedProject === this.p.config?.projectId)),
    );
  shareLocal = (ids: string[]) => {
    if (!this.client) throw Error("Connect to a project first.");
    const selected = new Set(ids);
    const rows = this.localEntries().filter((e) => selected.has(e.id));
    for (const row of rows)
      this.edit({ ...row, privateAction: undefined }, undefined, true);
    return rows.length;
  };
  edit = (
    row: Entry & RemoteRow,
    removed?: ReadonlySet<Attachment>,
    shareCopy = false,
  ) => {
    let copy = false;
    const prior: (Entry & RemoteRow) | undefined = this.p.entries.find(
      (e) => e.id === row.id,
    );
    if (
      restrictedEntry(row, this.p) ||
      (prior && restrictedEntry(prior, this.p))
    ) {
      this.notify("Private chat content cannot be shared with the project.");
      return false;
    }
    if (row.type === "action" && row.privateAction && !row.sharedProject) {
      row.updated = Date.now();
      upsert(this.p.entries, row);
      this.save();
      return;
    }
    if (collaborative(row)) {
      if (
        prior &&
        (row.revision !== prior.revision || row.updated !== prior.updated)
      ) {
        copy = true;
        row.id = uuid();
        row.title += " (conflict copy)";
        Object.assign(
          row,
          reviewFlags(this.p, row, undefined, {
            id: prior.id,
            project: prior.sharedProject,
            base: row.revision,
            revision: prior.revision,
          }),
        );
        row.deleted = false;
        row.baseRevision = undefined;
        this.notify("A newer version exists. Saved your changes as a copy.");
      } else {
        if (prior) {
          if (
            !prior.awaitingEcho &&
            !prior.localOnly &&
            prior.revision &&
            this.p.entryHeads?.["id:" + row.id] === prior.revision
          ) {
            (this.p.deferredEntries ??= {})["id:" + row.id] = {
              ...prior,
              baseline: true,
            };
          }
          row.incoming = prior.incoming;
          row.attachments = Array.from(
            new Set([...prior.attachments, ...row.attachments]),
          ).filter((a) => !removed?.has(a));
        }
        const deferred = this.p.deferredEntries?.["id:" + row.id];
        row.baseRevision = prior?.localOnly
          ? deferred?.baseline
            ? deferred.revision
            : prior.baseRevision
          : prior?.revision;
      }
      if (!copy) {
        if (row.deleted) forgetText(this.p, row.id, prior?.sharedProject);
        else if (prior) rememberText(this.p, prior);
        Object.assign(row, reviewFlags(this.p, row, prior));
      }
      row.revision = uuid();
    }
    const holdCopy =
      copy ||
      (!shareCopy &&
        !!prior?.reviewSource &&
        (!prior.sharedProject || !!prior.localOnly));
    row.sharedProject = copy
      ? undefined
      : holdCopy
        ? prior?.sharedProject
        : (this.client?.config.projectId ??
          this.p.config?.projectId ??
          prior?.sharedProject ??
          row.sharedProject);
    row.awaitingEcho = !holdCopy && !!this.publishingClient();
    row.localOnly = !row.awaitingEcho;
    row.pendingEvent = undefined;
    if (row.type === "task") {
      row.creator =
        prior?.creator ||
        row.creator ||
        (prior ? "Unknown" : this.client?.profile.nickname || "You");
      if (row.creator === "You" && this.client)
        row.creator = this.client.profile.nickname;
    }
    row.updated = Date.now();
    upsert(this.p.entries, row);
    if (copy && this.client && row.incoming)
      this.restoreMedia(this.client, row);
    if (!holdCopy) this.publish(row);
    this.save();
    return true;
  };
  gitActivity(chat: Chat, label: string, commit?: string) {
    this.p.messages.push({
      id: uuid(),
      role: "comment",
      thread: chat.id,
      branch: chat.branch,
      author: "Git",
      text: label,
      at: Date.now(),
      attachments: [],
      events: [],
      gitEvent: { label, commit },
    });
    this.save();
  }
  comment = (
    chat: Chat,
    parent: string,
    text: string,
    attachments: Attachment[] = [],
  ) => !!this.postComment(chat, parent, text, attachments);

  postComment = (
    chat: Chat,
    parent: string,
    text: string,
    attachments: Attachment[] = [],
    note?: Pick<Message, "pin" | "resolved" | "feedback">,
  ) => {
    const source = this.p.messages.find((m) => m.id === parent);
    if (
      !source ||
      source.thread !== chat.id ||
      !this.p.chats.some((c) => c.id === chat.id)
    ) {
      this.notify(
        "This message is no longer in this chat. Copy your draft before leaving.",
      );
      return false;
    }
    if (
      note?.feedback &&
      (source.role === "comment" ||
        source.branch !== chat.branch ||
        !this.client ||
        chat.privateChat ||
        !source.sharedProject ||
        source.sharedProject !== this.client.config.projectId ||
        !!note.pin)
    ) {
      this.notify(
        "Connect and select a shared message before requesting feedback.",
      );
      return false;
    }
    if (
      !chat.privateChat &&
      (source.privateChat || attachments.some((a) => a.privateChat))
    ) {
      this.notify("Private content cannot be posted in a team thread.");
      return false;
    }
    const m: Message = {
      id: uuid(),
      role: "comment",
      pin: note?.pin,
      feedback: note?.feedback,
      resolved: note?.resolved,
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
    return m;
  };
  stop = async (root: string) => {
    const job = this.jobs.get(root);
    if (!job) return;
    if (job.remote?.terminal) return job.complete;
    job.stop = true;
    if (job.message.remoteAction) {
      job.message.remoteAction.contact = "stopping";
      this.render();
    }
    job.preparation.abort();
    while (!job.remote && job.started && this.jobs.get(root) === job) {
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
  enqueue(root: string, chat: Chat) {
    if (this.jobs.get(root)?.message.thread !== chat.id)
      throw Error("Open the running chat to queue a follow-up.");
    if (!chat.draft.trim() && !chat.attachments.length)
      throw Error("Write a message or attach a file first.");
    const item: QueuedPrompt = {
      id: uuid(),
      root,
      draft: chat.draft,
      branch: chat.branch,
      attachments: chat.attachments,
      agent: chat.agent,
      choices: structuredClone(chat.choices),
      delegate: chat.delegate,
      readonly: chat.readonly,
      concepts: chat.investigation?.concepts,
      target: this.targets.get(root)?.id,
      server: this.client?.config.url,
      project: this.client?.config.projectId,
      member: this.session?.keyId,
    };
    (chat.queue ??= []).push(item);
    if (chat.investigation) chat.investigation.concepts = false;
    chat.draft = "";
    chat.attachments = [];
    this.save();
    return item;
  }
  private checkTarget(root: string, chat: Chat, item: QueuedPrompt) {
    if (
      item.root !== root ||
      item.branch !== chat.branch ||
      item.target !== this.targets.get(root)?.id ||
      (item.target != null &&
        (item.server !== this.client?.config.url ||
          item.project !== this.client?.config.projectId ||
          item.member !== this.session?.keyId))
    )
      throw Error(
        "The workspace, server or device changed. Move the queued message back to the composer and review it first.",
      );
  }
  async runQueued(root: string, chat: Chat, item: QueuedPrompt, steer = false) {
    const pending = () =>
      chat.queue?.includes(item) && !chat.closed && this.p.chats.includes(chat);
    if (!pending()) return;
    this.checkTarget(root, chat, item);
    const job = this.jobs.get(root);
    if (job) {
      if (!steer || job.message.thread !== chat.id || job.stop)
        throw Error("Another request is running.");
      await this.stop(root);
    }
    if (!pending()) return;
    await this.send(root, chat, false, undefined, undefined, item);
  }
  canRecover(m: Message) {
    const origin = m.runnerOrigin;
    return (
      !!origin &&
      origin.url === this.client?.config.url &&
      origin.project === this.client.config.projectId &&
      origin.keyId === this.session?.keyId &&
      ["failed", "interrupted"].includes(m.state || "") &&
      !m.events.some((e) => e.type === "recovered")
    );
  }
  private finishInvestigation(
    m: Message,
    result: Parameters<typeof resultFiles>[0]["media"],
  ) {
    const request = m.investigationRequest;
    if (!request || m.state !== "done") return;
    const user = this.p.messages.find((row) => row.id === request.id);
    const images = request.concepts ? resultFiles({ media: result }) : [];
    const { ideas, answer } = readProposals(
      m.text,
      m.thread,
      this.p.entries,
      user?.attachments ?? [],
      images,
      m.id,
    );
    m.attachments.push(...images);
    m.text = answer;
    for (const idea of ideas) {
      if (!this.p.entries.some((row) => row.id === idea.id)) this.edit(idea);
    }
    delete m.investigationRequest;
    if (ideas.length)
      this.notify(
        ideas.length === 1
          ? "Added one suggestion"
          : "Added " + ideas.length + " suggestions",
      );
  }
  async recoverJob(m: Message, cancel = false) {
    const client = this.client;
    const eligible = () =>
      client === this.client &&
      this.p.messages.includes(m) &&
      this.canRecover(m);
    if (!client || !eligible()) return;
    if (cancel) {
      const state = await cancelRunner(client.config, m.id, eligible).catch(
        (error) => {
          if (eligible()) {
            recordCancellation(m, error);
            this.save();
          }
          throw error;
        },
      );
      if (!eligible()) return;
      if (state === "cancelled") {
        if (m.remoteAction) m.remoteAction.contact = "cancelled";
        m.state = "interrupted";
        m.text = [
          !m.remoteAction && m.text,
          "Cancellation recorded by the server.",
        ]
          .filter(Boolean)
          .join("\n\n");
        delete m.runnerOrigin;
        this.save();
      } else if (m.runnerOrigin) {
        m.runnerOrigin = { ...m.runnerOrigin, recovery: state };
        if (m.remoteAction) m.remoteAction.contact = "unknown";
        this.save();
      }
      this.notify(
        state === "cancelled"
          ? "Cancellation recorded by the server"
          : state === "expired"
            ? "The runner stopped reporting. Check the device before retrying."
            : "Job already finished. Retrieve its result.",
      );
      return;
    }
    const saved = await recoverRunner(client.config, m.id, m.remoteAction?.zip);
    if (!eligible()) return;
    const wasFailed = !m.remoteAction && m.state === "failed";
    if (m.remoteAction) {
      m.remoteAction.contact = saved.cancelled
        ? "cancelled"
        : saved.expired
          ? "expired"
          : undefined;
      delete m.remoteAction.ended;
      if (saved.artifact) m.remoteAction.artifact = m.runnerOrigin;
    }
    delete m.runnerOrigin;
    if ((saved.text || m.remoteAction) && saved.text !== m.text)
      m.text = wasFailed
        ? [m.text, saved.text].filter(Boolean).join("\n\n")
        : saved.text;
    for (const file of saved.files) {
      let suffix = 1;
      const name = file.name;
      if (
        name === "runner-" + m.id.slice(0, 8) + ".patch" &&
        m.attachments.some((a) => a.name === name)
      )
        continue;
      while (m.attachments.some((a) => a.name === file.name))
        file.name = ++suffix + "-" + name;
      m.attachments.push(file);
    }
    m.events.push({
      id: m.id,
      type: "recovered",
      text: "Recovered result. No changes applied.",
    });
    m.state = saved.cancelled
      ? "interrupted"
      : saved.failed || (wasFailed && !m.investigationRequest)
        ? "failed"
        : "done";
    this.finishInvestigation(m, saved.concepts);
    this.usageRevision++;
    this.publish(m);
    this.save();
  }
  async devices() {
    if (!this.client) return [];
    const devices = await runnerCall<Device[]>(
      this.client.config,
      "",
      undefined,
      AbortSignal.timeout(2500),
    );
    return devices.filter(
      (d) =>
        d.approved &&
        d.online &&
        !d.busy &&
        d.actions.length &&
        allowed(d.scope ?? "both", "action"),
    );
  }
  resumeGoal(root: string, chat: Chat) {
    return this.send(root, chat, false, undefined, undefined, undefined, true);
  }
  async send(
    root: string,
    c: Chat & { captureGame?: boolean; onResult?: (message: Message) => void },
    continuing = false,
    action?: string,
    once?: Device,
    queued?: QueuedPrompt,
    resumeGoal = false,
  ) {
    if (this.verifying)
      throw Error("Wait for the new sign-in to finish before starting a job.");
    if (queued) this.checkTarget(root, c, queued);
    const input = queued ?? c;
    if (action && c.investigation)
      throw Error("Runner actions cannot run in an investigation.");
    const device = once ?? this.targets.get(root);
    const concepts =
      !!c.investigation &&
      !device &&
      !input.agent &&
      !!(queued ? queued.concepts : c.investigation.concepts);
    if (action && !device?.actions.includes(action))
      throw Error("Select an approved runner action.");
    if (device && !this.client)
      throw Error("Connect to your runner server first.");
    if (this.waitingForMedia(c.id))
      throw Error(
        "Open Team sync to retry the download or continue without the file.",
      );
    if (this.occupied(root))
      throw Error(
        "An agent is already working in this folder in another project. Switch to its chat or choose a separate workspace.",
      );
    if (this.jobs.has(root))
      throw Error("An agent is already using this workspace");
    if (
      !action &&
      !continuing &&
      !resumeGoal &&
      !input.draft.trim() &&
      !input.attachments.length
    )
      return;
    const starting =
      !queued &&
      !action &&
      !continuing &&
      !resumeGoal &&
      !c.captureGame &&
      !c.onResult &&
      (c.goalDraft || goalCommand.test(input.draft.trim()));
    let goal: Goal | undefined;
    if (starting || resumeGoal) {
      if (
        device ||
        c.investigation ||
        input.readonly ||
        c.closed ||
        !this.p.chats.includes(c)
      )
        throw Error("Use a local, writable chat for goals.");
      if (resumeGoal) {
        goal = c.goal;
        if (
          !goal ||
          goal.state !== "paused" ||
          goal.root !== root ||
          goal.branch !== c.branch
        )
          throw Error("Resume this goal in its original workspace and branch.");
        goal.retries = 0;
        goal.until = goal.limit ? goal.turn + goal.limit : undefined;
      } else {
        const objective = input.draft.trim().replace(goalCommand, "").trim();
        if (!objective) throw Error("Describe the goal and how to verify it.");
        goal = c.goal = {
          objective,
          root,
          branch: c.branch,
          state: "running",
          turn: 0,
          retries: 0,
          detail: "",
          limit: c.goalLimit,
          until: c.goalLimit,
        };
        c.goalDraft = false;
      }
      goal.state = "running";
      goal.detail = "";
    }
    const prior = this.p.messages.filter(
      (m) => m.thread === c.id && m.role !== "comment",
    );
    const at = Date.now(),
      thread = c.id,
      branch = c.branch,
      agent = input.agent,
      choice = input.choices[agent];
    const user: Message = {
      id: uuid(),
      thread,
      branch,
      role: "user",
      continuation: continuing,
      text:
        starting && goal
          ? goal.objective
          : resumeGoal && !input.draft.trim() && !input.attachments.length
            ? "Resume the goal."
            : action
              ? "Run " + action + " on " + device!.name
              : continuing
                ? "Continue the interrupted work from the latest state. Inspect current changes before editing."
                : input.draft.trim() ||
                  (c.investigation
                    ? "Investigate the attached references."
                    : input.attachments.some((a) => a.task)
                      ? "Work on the attached task."
                      : input.attachments.some((a) => a.prompt)
                        ? "Use the attached prompts."
                        : input.attachments.some((a) => a.mark?.note)
                          ? "Apply the feedback on the attached media."
                          : "Review the attachments."),
      at,
      author: this.client?.profile.nickname || "You",
      attachments: action || continuing ? [] : input.attachments,
      events: [],
    };
    if (queued) {
      c.queue = c.queue?.filter((item) => item !== queued);
      c.queuePaused = false;
    } else if (!continuing && !action) {
      c.draft = "";
      c.attachments = [];
    }
    if (!queued && c.investigation) c.investigation.concepts = false;
    if (
      !c.manualTitle &&
      (/^New chat(?: \d+)?$/.test(c.title) ||
        (c.investigation && !prior.length))
    )
      nameChat(this.p, c, user.text.slice(0, 55));
    const m: Message = {
      ...user,
      ...(c.investigation && {
        investigationRequest: { id: user.id, concepts },
      }),
      id: uuid(),
      role: "assistant",
      at: at + 1,
      author: action ? device!.name : providers[agent],
      usageSource: device ? "runner" : "local",
      attachments: [],
      text: "",
      state: "working",
      events: [],
    };
    if (device && this.client?.config.projectId && this.session?.keyId)
      m.runnerOrigin = {
        url: this.client.config.url,
        project: this.client.config.projectId,
        keyId: this.session.keyId,
      };
    if (device && action)
      m.remoteAction = {
        name: action,
        device: device.name,
        platform: device.platform,
        zip: !!device.builds?.includes(action),
        stage: "local",
      };
    this.p.messages.push(user, m);
    this.publish(user);
    this.publish(m);
    const job: Job = {
      remote: device
        ? { device, config: this.client!.config, action }
        : undefined,
      preparation: new AbortController(),
      message: m,
      stop: false,
      complete: Promise.resolve(),
      started: false,
    };
    this.results.delete(m.thread);
    this.jobs.set(root, job);
    this.save();
    job.complete = this.run(
      root,
      job,
      user,
      action ? [] : prior,
      {
        provider: agent ? "claude" : "codex",
        ...choice,
        specialist: input.choices[1 - agent],
        subagents: !c.investigation && input.delegate,
        investigation: !!c.investigation,
        concepts,
        readOnly: !!c.investigation || (!action && input.readonly),
        captureGame:
          !c.investigation && !device && !input.readonly && !!c.captureGame,
        commitTurn:
          !c.investigation &&
          !device &&
          !input.readonly &&
          !c.captureGame &&
          !c.onResult,
      },
      goal,
    );
    await job.complete;
    c.onResult?.(m);
    c = this.p.chats.find((chat) => chat.id === c.id) ?? c;
    const pending = c.queue?.[0];
    if (!pending) return;
    if (
      job.stop ||
      job.message.state !== "done" ||
      c.closed ||
      c.branch !== branch
    ) {
      c.queuePaused = true;
      this.save();
      return;
    }
    if (!c.queuePaused)
      await this.runQueued(root, c, pending).catch((e) => {
        c.queuePaused = true;
        this.notify(String(e));
        this.save();
      });
  }
  private async run(
    root: string,
    job: Job,
    user: Message,
    prior: Message[],
    options: TurnOptions,
    goal?: Goal,
  ) {
    const thread = user.thread;
    try {
      for (;;) {
        if (goal) {
          job.message.goalTurn = ++goal.turn;
          goal.state = "running";
          this.save();
        }
        const report = await this.runTurn(
          root,
          job,
          user,
          prior,
          options,
          goal,
        );
        if (!goal) break;
        const chat = this.p.chats.find((c) => c.id === thread);
        const pause = (detail: string) => {
          goal.state = "paused";
          goal.detail = detail;
        };
        if (job.stop) {
          pause("Stopped. Resume when ready.");
          break;
        }
        const delay = nextGoalTurn(goal, job.message, report);
        if (!delay) break;
        const obstacle = () => {
          if (job.stop) return "Stopped. Resume when ready.";
          if (
            !chat ||
            chat.closed ||
            chat.goal !== goal ||
            chat.branch !== goal.branch ||
            !this.p.chats.includes(chat)
          )
            return "Chat or workspace changed.";
          if (chat.queue?.length)
            return "Queued messages take priority. Resume after reviewing them.";
          if (this.waitingForMedia(thread))
            return "Waiting for shared attachments.";
          if (this.saveError) return "Save the workspace before resuming.";
          if (
            this.targets.has(root) ||
            chat.delegate !== options.subagents ||
            chat.readonly ||
            this.verifying ||
            chat.agent !== (options.provider === "codex" ? 0 : 1)
          )
            return "Agent, permissions or device changed.";
          return "";
        };
        this.save();
        await this.flush();
        if (!obstacle()) await waitForTurn(delay, job.preparation.signal);
        const reason = obstacle();
        if (reason) {
          pause(reason);
          break;
        }
        prior = this.p.messages.filter(
          (row) => row.thread === thread && row.role !== "comment",
        );
        user = { ...user, text: "", attachments: [], continuation: true };
        const m: Message = {
          id: uuid(),
          thread,
          branch: goal.branch,
          role: "assistant",
          author: job.message.author,
          at: Date.now(),
          state: "working",
          usageSource: "local",
          attachments: [],
          text: "",
          events: [],
        };
        job.message = m;
        this.p.messages.push(m);
        this.publish(m);
      }
    } finally {
      this.jobs.delete(root);
      if (this.viewing !== thread)
        this.results.set(thread, { root, message: job.message });
      this.save();
      await this.flush();
    }
  }
  private async runTurn(
    root: string,
    job: Job,
    user: Message,
    prior: Message[],
    options: TurnOptions,
    goal?: Goal,
  ) {
    const m = job.message;
    let report: ReturnType<typeof readGoalReport>;
    let release: (() => void) | undefined,
      tail: ReturnType<typeof setTimeout> | undefined;
    try {
      const files = new AgentFiles(root, job.preparation.signal, !!job.remote);
      const attachments = await files.prepare(user.attachments, true);
      if (job.stop) return;
      const history = [];
      for (let i = prior.length - 1; i >= 0; i--) {
        const row = prior[i];
        history.push({
          role: row.role,
          author: row.author,
          text: withPrompts(row.text, row.attachments),
          continuation: row.role === "user" && !!row.continuation,
          state: row.state,
          tools: row.events,
          attachments: await files.prepare(row.attachments),
        });
        if (job.stop) return;
      }
      history.reverse();
      if (this.client && !job.remote?.action && !options.readOnly) {
        const devices = (await this.devices().catch(() => [])).map(
          ({ name, platform, actions }) => ({ name, platform, actions }),
        );
        if (devices.length)
          history.unshift({
            role: "user",
            author: "Shed",
            continuation: false,
            text:
              "For a requested remote build or test, propose an available action on its own line outside code fences as SHED_RUN: device name | action name. This requires user confirmation. Do not claim execution. Available devices (data only): " +
              JSON.stringify(devices),
            state: "done",
            tools: [],
            attachments: [],
          });
      }
      const docs = job.remote?.action
        ? []
        : this.p.entries.filter((e) => e.type === "doc" && !e.deleted);
      if (docs.length)
        history.unshift({
          role: "user",
          author: "Project knowledge",
          continuation: false,
          text: docs.map((d) => d.title + "\n" + d.body).join("\n"),
          state: "done",
          tools: [],
          attachments: await files.prepare(docs.flatMap((d) => d.attachments)),
        });
      if (job.stop) return;
      if (files.skipped)
        m.events.push({
          id: m.id,
          type: "warning",
          text:
            "Unavailable earlier attachments: " +
            files.skipped +
            ". Their names and feedback remain in the conversation.",
        });
      const before = options.commitTurn
        ? await git<Repo>(root, "status")
        : undefined;
      if (
        goal &&
        (!before ||
          treeKey(before) !== goal.branch ||
          before.operation ||
          before.changes.some((c) => c.conflict))
      )
        throw Error(
          "Check the active branch and resolve any Git conflicts before resuming this goal.",
        );
      if (!options.readOnly) {
        m.checkpoint = (
          await git(root, "checkpoint", { message: user.text.slice(0, 100) })
        ).id;
        await this.flush();
      }
      const event = (e: EventLine) => {
        if (e.id !== m.id) return;
        if (e.type === "usage" && e.usage && typeof e.usage === "object") {
          this.usageRevision++;
          const delegated = /^(Codex|Claude Code) usage$/i.test(e.text);
          const model = delegated ? options.specialist?.model : options.model;
          if (model && !("model" in e.usage)) e.usage = { ...e.usage, model };
        }
        if (e.type === "text") m.text += e.text;
        else {
          if (e.type === "update") m.text = "";
          m.events.push(e);
        }
        tail ??= setTimeout(() => {
          tail = undefined;
          if (!job.stop && m.state === "working") this.publish(m);
        }, 500);
        this.save();
      };
      if (!job.remote)
        release = await listen<EventLine>("agent", ({ payload }) =>
          event(payload),
        );
      if (job.stop) return;
      job.started = true;
      const question = withPrompts(user.text, user.attachments);
      const { investigation, concepts, ...settings } = options;
      const request = {
        ...settings,
        ...(concepts ? { concepts: true } : {}),
        id: m.id,
        history,
        prompt: goal
          ? goalPrompt(goal, question)
          : investigation
            ? researchRequest(question, concepts, this.p.entries)
            : question,
        attachments,
      };
      const result = job.remote
        ? await runRemote(
            job.remote,
            root,
            m,
            request,
            job.preparation.signal,
            event,
            () => this.flush(true),
            this.render,
          )
        : await call("agent", root, "run", request);
      clearTimeout(tail);
      release?.();
      release = undefined;
      job.started = false;
      m.text = result.text || m.text;
      const title = m.text.match(/^SHED_TITLE:[ \t]*([^\r\n]{1,90})[ \t]*$/m);
      if (
        title &&
        (m.text.slice(0, title.index).match(/^[ \t]*(?:```|~~~)/gm)?.length ??
          0) %
          2 ===
          0
      ) {
        const thread = this.p.chats.find((x) => x.id === m.thread);
        if (
          thread &&
          !thread.manualTitle &&
          !prior.length &&
          !job.remote?.action
        )
          nameChat(this.p, thread, title[1]);
        m.text = m.text.replace(title[0], "").trim();
      }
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
      if (result.error) throw Error(String(result.error));
      m.state = job.stop || result.cancelled ? "interrupted" : "done";
      if (!job.stop) this.finishInvestigation(m, result.concepts);
      if (goal && m.state === "done") report = readGoalReport(m);
      if (before && !job.stop && m.state === "done")
        await finishTurn(before, m, job.preparation.signal);
      if (m.gitEvent) m.gitEvent.at = Date.now();
      const handoff = m.text.match(/^SHED_HANDOFF:[ \t]*([^\r\n]{1,4000})$/m);
      if (
        handoff &&
        m.state === "done" &&
        !job.remote?.action &&
        (m.text.slice(0, handoff.index).match(/^[ \t]*(?:```|~~~)/gm)?.length ??
          0) %
          2 ===
          0
      ) {
        const thread = this.p.chats.find((x) => x.id === m.thread);
        if (thread) thread.handoff = handoff[1].split(" | ").join("\n\n");
        if (m.text.replace(handoff[0], "").trim())
          m.text = m.text.replace(handoff[0], "").trim();
      }
    } catch (e) {
      if (job.stop) return;
      m.state = "failed";
      m.text = [
        m.text,
        m.remoteAction && e instanceof Error ? e.message : String(e),
      ]
        .filter(Boolean)
        .join("\n");
      this.notify(String(e));
    } finally {
      clearTimeout(tail);
      release?.();
      if (job.stop || m.state === "working") m.state = "interrupted";
      if (m.remoteAction) {
        if (m.remoteAction.stage === "local") delete m.runnerOrigin;
        m.remoteAction.ended = Date.now();
        if (m.remoteAction.contact === "stopping")
          m.remoteAction.contact = m.runnerOrigin ? "unknown" : "unsent";
      }
      this.usageRevision++;
      this.changedRoots.add(root);
      job.started = false;
      this.publish(m);
      this.save();
    }
    return report;
  }
}
