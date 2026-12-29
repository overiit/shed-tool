import {
  BUILD_CHUNK,
  MAX_EVENT,
  MAX_FILE,
  PRESENCE_TTL,
  presencePath,
  isId,
  isFileId,
  isText,
  validEvent,
  validPresence,
  type AccessKey,
  type Feed,
  type Location,
  type Presence,
  type PresenceInput,
  type Profile,
  type Session,
  type SyncEvent,
  type WriteEvent,
} from "./protocol";
import { Outbox, QueueUpgradeBlocked } from "./outbox";
import {
  clientHeaders,
  compatible,
  incompatibility,
  serverVersion,
  versionProblem,
  validVersion,
  type VersionInfo,
} from "./version";
import type {
  StorageStatus,
  StorageConfig,
  StorageUsage,
  Backend,
} from "./storage-api";

export type {
  AccessKey,
  Handoff,
  Presence,
  Project,
  Session,
  SyncEvent,
} from "./protocol";
export type Config = {
  url: string;
  key: string;
  projectId?: string;
  serverId?: string;
  nickname: string;
  deviceId?: string;
  queueId?: string;
  shareTyping?: boolean;
  shareFilenames?: boolean;
  shareCursor?: boolean;
};
export type Handlers = {
  beforeSync?: (session: Session) => Promise<void>;
  onRejected?: (eventId?: string) => void;
  onCaughtUp?: () => void;
  onRecovered?: () => void;
  onEvents?: (events: SyncEvent[]) => void | Promise<void>;
  onPeers?: (peers: Presence[]) => void;
  onProjectName?: (name: string) => void;
  onStatus?: (status: string) => void;
};

const profileKey = "shed.device";
function device() {
  let id = localStorage.getItem(profileKey);
  if (!id || !isId(id)) {
    id = crypto.randomUUID();
    localStorage.setItem(profileKey, id);
  }
  return id;
}

export function endpoint(base: string) {
  let u: URL;
  try {
    u = new URL(base.trim());
  } catch {
    throw Error("Enter a complete server address starting with https://.");
  }
  if (u.username || u.password || /[?#]/.test(u.href))
    throw Error(
      "Use a server address without credentials or query parameters.",
    );
  if (
    u.protocol !== "https:" &&
    !(
      u.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
    )
  )
    throw Error("Remote sync requires HTTPS.");
  return u.href.replace(/\/+$/, "");
}
export function projectUrl(base: string, path?: string) {
  if (path === undefined) return endpoint(base);
  if (path !== "" && !/^\/p\/[a-f0-9-]{36}$/.test(path))
    throw Error("Invalid project address.");
  return endpoint(base).replace(/\/p\/[a-f0-9-]{36}$/, "") + path;
}
export type DirectoryProject = import("./protocol").Project & { path: string };
export type ServerDirectory = {
  owner: boolean;
  projects: DirectoryProject[];
  emptyRoot?: string;
  archived?: DirectoryProject[];
  archivedCount?: number;
};
function validDirectory(rows: unknown): rows is DirectoryProject[] {
  return (
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        isId(row?.id) &&
        isText(row.name, 96) &&
        typeof row.repo === "string" &&
        row.repo.length <= 1024 &&
        (row.path === "" || row.path === "/p/" + row.id),
    )
  );
}
export async function directory(
  url: string,
  key: string,
  signal?: AbortSignal,
): Promise<ServerDirectory> {
  const base = projectUrl(url, "");
  await checkServer(base, signal);
  const data = await (
    await request(base + "/v1/projects?view=directory", {}, key, signal)
  ).json();
  if (Array.isArray(data)) {
    if (!validDirectory(data)) throw Error("Invalid project directory.");
    const session = await (
      await request(base + "/v1/session", {}, key, signal)
    ).json();
    return { owner: session.owner === true, projects: data };
  }
  if (
    !validDirectory(data?.projects) ||
    (data.archived !== undefined && !validDirectory(data.archived)) ||
    typeof data.owner !== "boolean"
  )
    throw Error("Invalid project directory.");
  return data;
}
export type SharedLink = {
  type: "invites" | "playtests";
  id: string;
  name: string;
  expires: number;
};
export async function sharedLinks(
  url: string,
  key: string,
  remove?: SharedLink,
) {
  const base = endpoint(url);
  await checkServer(base);
  if (remove) {
    if (!isId(remove.id)) throw Error("Invalid link.");
    await (
      await request(
        base + "/v1/" + remove.type + "/" + remove.id,
        { method: "DELETE" },
        key,
      )
    ).json();
  }
  return (
    await Promise.all(
      (["invites", "playtests"] as const).map(async (type) => {
        const rows = await (
          await request(base + "/v1/" + type, {}, key)
        ).json();
        if (
          !Array.isArray(rows) ||
          !rows.every(
            (row) =>
              isId(row?.id) &&
              isText(row.label || row.name, 256) &&
              Number.isSafeInteger(row.expires),
          )
        )
          throw Error("Invalid shared link.");
        return rows.map(({ id, name, label, expires }) => ({
          id,
          type,
          name: label || name,
          expires,
        }));
      }),
    )
  ).flat();
}
export async function updateProject(
  url: string,
  key: string,
  row: DirectoryProject,
  previousArchived: boolean,
  update: { name: string } | { archived: boolean },
) {
  if (!isId(row.id)) throw Error("Invalid project ID.");
  const base = projectUrl(url, "");
  await checkServer(base);
  await request(
    base + "/v1/projects/" + row.id + "/settings",
    {
      method: "POST",
      body: JSON.stringify({
        ...update,
        previousName: row.name,
        previousArchived,
      }),
    },
    key,
  );
}
export async function projects(
  url: string,
  key: string,
  create?: { name: string; repo: string },
): Promise<DirectoryProject[]> {
  await checkServer(url);
  const res = await request(
    endpoint(url) + "/v1/projects",
    create ? { method: "POST", body: JSON.stringify(create) } : {},
    key,
  );
  const result = await res.json();
  return create ? [result] : result;
}

export { BUILD_CHUNK };
function hex(bytes: Uint8Array) {
  return Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("");
}
export async function hash(data: ArrayBuffer) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}
export class InvitationError extends Error {
  constructor(readonly retry: boolean) {
    super(
      retry
        ? "No confirmation came back. Retry in this window within 10 minutes. If recovery fails, ask the owner to revoke any unused sign-in before inviting you again."
        : "This invitation may have expired, been used or been revoked. Ask the owner for a new link.",
    );
  }
}
const inflight = new Map<string, Promise<Config>>();
const joinClaims = new Map<string, { claim: string; expires: number }>();
function retryClaim(fingerprint: string) {
  const now = Date.now();
  for (const [id, value] of joinClaims)
    if (value.expires <= now) joinClaims.delete(id);
  const claim =
    joinClaims.get(fingerprint)?.claim ??
    hex(crypto.getRandomValues(new Uint8Array(32)));
  joinClaims.set(fingerprint, { claim, expires: now + 660000 });
  return claim;
}
async function redeemInvitation(
  server: string,
  code: string,
  nickname: string,
  fingerprint: string,
): Promise<Config> {
  await checkServer(server);
  const claim = retryClaim(fingerprint);
  try {
    const response = await request(server + "/v1/join", {
      method: "POST",
      body: JSON.stringify({ code, claim }),
    });
    const data = await response.json();
    const id = data?.project?.id;
    const url = projectUrl(server, data?.path);
    if (
      !isId(id) ||
      typeof data?.key !== "string" ||
      !/^shed_[A-Za-z0-9_-]{43}$/.test(data.key) ||
      (data.path !== "" && data.path !== "/p/" + id) ||
      (server !== projectUrl(server, "") &&
        server !== projectUrl(server, "/p/" + id))
    )
      throw new InvitationError(true);
    return { url, key: data.key, nickname, projectId: id };
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.code === 403 && !(error instanceof GatewayError)) {
        joinClaims.delete(fingerprint);
        throw new InvitationError(false);
      }
      throw error;
    }
    throw new InvitationError(true);
  }
}

export type LinkIdentity = Pick<
  Config,
  "url" | "projectId" | "deviceId" | "queueId" | "serverId"
>;
export function linkIdentity(config: Config): LinkIdentity {
  const { url, projectId, deviceId, queueId, serverId } = config;
  return { url, projectId, deviceId, queueId, ...(serverId && { serverId }) };
}
export async function queueIdentity(config: Config) {
  return (
    config.queueId || (await hash(new TextEncoder().encode(config.key).buffer))
  );
}
export function sameLink(a: LinkIdentity, b: LinkIdentity) {
  return (
    !!a.projectId &&
    a.projectId === b.projectId &&
    endpoint(a.url) === endpoint(b.url)
  );
}
export class HttpError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}
export class GatewayError extends HttpError {}
export class ProtocolError extends HttpError {
  constructor(
    readonly server?: VersionInfo,
    readonly status?: number,
    message = incompatibility(server),
  ) {
    super(426, message);
  }
}
let resolvePrivateKey:
  ((key: string, origin: string) => Promise<string>) | undefined;
export function privateHostAuth(
  resolve: NonNullable<typeof resolvePrivateKey>,
) {
  resolvePrivateKey = resolve;
}
export const isPrivateHost = (key: string) =>
  /^local-host:[a-f0-9]{64}$/.test(key);
export async function request(
  url: string,
  init: RequestInit,
  key?: string,
  signal?: AbortSignal,
  timeout = 15000,
) {
  const timer = AbortSignal.timeout(timeout);
  const headers = new Headers(init.headers);
  const version = url.endsWith("/v1/version");
  if (
    version &&
    (key || init.body || init.headers || (init.method && init.method !== "GET"))
  )
    throw Error("The version check must be a public GET.");
  if (!version)
    for (const [header, value] of Object.entries(clientHeaders))
      headers.set(header, value);
  if (key && isPrivateHost(key)) {
    if (!resolvePrivateKey)
      throw Error("Open Shed to connect to this private server.");
    key = await resolvePrivateKey(key, new URL(url).origin);
  }
  if (key) headers.set("Authorization", "Bearer " + key);
  if (typeof init.body === "string")
    headers.set("Content-Type", "application/json");
  const response = await fetch(url, {
    ...init,
    headers,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, timer]) : timer,
  });
  const info = serverVersion(response.headers);
  if (version && !response.ok) {
    void response.body?.cancel().catch(() => {});
    const status = response.status;
    if (status === 426) throw new ProtocolError(info, status);
    if ([401, 403, 404, 405].includes(status))
      throw new ProtocolError(undefined, status, versionProblem(status));
    if (!info && status >= 500)
      throw new GatewayError(status, versionProblem(status));
    throw new HttpError(status, versionProblem(status));
  }
  if (response.ok && (!info || !compatible(info))) {
    void response.body?.cancel().catch(() => {});
    if (version && !info)
      throw new ProtocolError(
        undefined,
        response.status,
        response.headers
          .get("content-type")
          ?.toLowerCase()
          .includes("text/html")
          ? "Received a web page instead of Shed sync. Check the server address and proxy login rules."
          : "Missing Shed version headers. Check that the proxy preserves and exposes X-Shed-* headers and the server is up to date.",
      );
    throw new ProtocolError(info);
  }
  if (!response.ok) {
    if (response.status === 426 && (!info || !compatible(info))) {
      void response.body?.cancel().catch(() => {});
      throw new ProtocolError(info);
    }
    if (
      !info &&
      (response.status >= 500 ||
        /\/v1\/(?:projects|join|session)(?:\?|$)/.test(url))
    ) {
      void response.body?.cancel().catch(() => {});
      throw new GatewayError(
        response.status,
        "HTTP " +
          response.status +
          " without Shed headers. Check proxy access and routing.",
      );
    }
    const reason = await response.json().catch(() => ({}));
    throw new HttpError(
      response.status,
      reason?.error || "Sync failed (" + response.status + ")",
    );
  }
  return response;
}
export class VersionUnavailable extends TypeError {
  constructor(readonly url: string) {
    super(
      "Cannot reach Shed sync. Check the server address, DNS and HTTPS certificate.",
    );
  }
}
async function versionDocument(response: Response) {
  const stream = response.body?.getReader();
  if (!stream) return;
  const bytes = new Uint8Array(8192);
  let length = 0;
  for (;;) {
    const chunk = await stream.read();
    if (chunk.done) break;
    if (length + chunk.value.length > bytes.length) {
      void stream.cancel().catch(() => {});
      return;
    }
    bytes.set(chunk.value, length);
    length += chunk.value.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
  } catch {
    return;
  }
}
export async function checkServer(
  url: string,
  signal?: AbortSignal,
): Promise<VersionInfo> {
  const target = endpoint(url) + "/v1/version";
  try {
    const response = await request(target, {}, undefined, signal);
    const value = await versionDocument(response).catch((error) => {
      signal?.throwIfAborted();
      if (
        error instanceof DOMException &&
        ["TimeoutError", "AbortError"].includes(error.name)
      )
        throw new HttpError(
          504,
          "The version response timed out. Check the proxy and sync service health.",
        );
      throw new HttpError(
        502,
        "The version response was interrupted. Check the proxy connection and try again.",
      );
    });
    const info = serverVersion(response.headers)!;
    if (
      !validVersion(value) ||
      value.release !== info.release ||
      value.protocol !== info.protocol ||
      value.minimum !== info.minimum
    )
      throw new ProtocolError(
        undefined,
        response.status,
        "Invalid or inconsistent version response. Disable caching for /v1/ and check the sync deployment.",
      );
    return info;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof DOMException && error.name === "TimeoutError")
      throw new HttpError(
        504,
        "The version check timed out. Check the address and sync service health.",
      );
    if (error instanceof TypeError) throw new VersionUnavailable(target);
    throw error;
  }
}
export function pause(signal: AbortSignal, ms: number) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}
const offline = "Offline. Retrying sync.";
const longPolls = new Map<string, number>();
const maxLongPollsPerOrigin = 4;
const unreachable = (error: unknown) =>
  !(error instanceof HttpError) ||
  error.code === 502 ||
  error.code === 504 ||
  (error instanceof GatewayError && error.code >= 500);
const failure = (err: unknown) =>
  err instanceof QueueUpgradeBlocked ||
  (err instanceof HttpError && !unreachable(err))
    ? err.message
    : offline;
const delay = (attempt: number) =>
  Math.min(30000, 500 * 2 ** Math.min(attempt, 6)) + Math.random() * 200;

export async function uploadBuild(
  file: Pick<File, "name" | "size" | "slice">,
  url: string,
  key: string,
  upload: AbortSignal,
  progress: (percent: number) => void,
  retry?: (attempt: number) => void,
  reuse?: (bytes: number) => void,
) {
  const chunk = BUILD_CHUNK;
  if (
    !file.size ||
    file.size > chunk * 1024 ||
    !file.name.toLowerCase().endsWith(".zip")
  )
    throw Error("Choose a ZIP archive up to 8 GiB.");
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (
    signature[0] !== 80 ||
    signature[1] !== 75 ||
    signature[2] !== 3 ||
    signature[3] !== 4
  )
    throw Error("Invalid or empty ZIP archive.");
  const parts: string[] = [];
  for (let i = 0; i < file.size; i += chunk) {
    upload.throwIfAborted();
    const block = await file.slice(i, i + chunk).arrayBuffer();
    if (block.byteLength !== Math.min(chunk, file.size - i))
      throw Error(
        "The build changed during upload. Select the completed ZIP and try again.",
      );
    const id = await hash(block);
    if (reuse) {
      const cached = await request(
        url + id,
        { method: "POST" },
        key,
        upload,
        5000,
      )
        .then((r) => r.json())
        .catch((e) => {
          if (e instanceof HttpError && [401, 403, 426].includes(e.code))
            throw e;
          return null;
        });
      upload.throwIfAborted();
      if (cached?.reused === true && cached.id === id) {
        reuse(block.byteLength);
        parts.push(id);
        progress(Math.floor((100 * (i + block.byteLength)) / file.size));
        continue;
      }
      if (!cached || cached.stop || cached.reused !== false) reuse = undefined;
    }
    for (let attempt = 0; ; attempt++) {
      upload.throwIfAborted();
      try {
        const ack = await request(
          url + id,
          { method: "PUT", body: block },
          key,
          upload,
          120000,
        );
        if ((await ack.json()).id !== id)
          throw new HttpError(422, "Upload verification failed.");
        break;
      } catch (e) {
        const transient =
          e instanceof HttpError
            ? e.code === 408 || e.code === 429 || e.code >= 500
            : e instanceof Error;
        if (!transient || attempt >= 9 || upload.aborted) throw e;
        retry?.(attempt + 1);
        await pause(upload, Math.min(8000, delay(attempt)));
      }
    }
    parts.push(id);
    progress(Math.floor((100 * (i + block.byteLength)) / file.size));
  }
  upload.throwIfAborted();
  const name = file.name.slice(-150).replace(/[^-a-zA-Z0-9_. ()+]/g, "_");
  return { name, parts };
}

export class SyncClient {
  readonly config: Config;
  readonly profile: Profile;
  private readonly hooks: Handlers;
  private readonly base: string;
  private readonly lifetime = new AbortController();
  private session?: Session;
  get connected() {
    return !!this.session && !this.signal.aborted;
  }
  private startPromise?: Promise<Session>;
  private current?: PresenceInput;
  private lastPresence = "";
  private expiry?: ReturnType<typeof setTimeout>;
  private changed = false;
  private queue?: Outbox;
  private sending = false;
  private dirty = false;
  private lastStatus = "";
  private pendingError = "";
  private connection = "Connecting";
  private wake = new AbortController();
  retryNow = () => {
    this.wake.abort();
    this.wake = new AbortController();
  };
  private async backoff(
    source: "connection" | "pendingError",
    attempt: number,
    error: unknown,
    wake: AbortSignal,
  ) {
    const network = unreachable(error);
    await pause(
      network ? AbortSignal.any([this.signal, wake]) : this.signal,
      delay(attempt),
    );
    if (network && wake.aborted && !this.signal.aborted) {
      if (this[source] === offline) {
        this[source] = "Reconnecting";
        this.report();
      }
      return 0;
    }
    return attempt + 1;
  }
  private readonly transfers = new Map<string, Promise<Blob>>();
  private readonly receivedFiles = new Set<string>();
  hasFile(id: string) {
    return this.receivedFiles.has(id);
  }
  private received(id: string) {
    if (this.receivedFiles.size >= 2048) this.receivedFiles.clear();
    this.receivedFiles.add(id);
  }
  private readonly waiting: Array<() => void> = [];
  private active = 0;

  constructor(config: Config, hooks: Handlers = {}) {
    const url = endpoint(config.url);
    if (!isText(config.nickname, 64) || !isText(config.key, 256))
      throw Error("Enter a nickname and an API key.");
    if (config.projectId && !isId(config.projectId))
      throw Error("Invalid project ID.");
    const deviceId = config.deviceId || device();
    if (!isId(deviceId)) throw Error("Invalid device ID.");
    this.config = { ...config, url, deviceId };
    this.profile = { deviceId, nickname: config.nickname.trim() };
    this.base = url + "/v1/";
    this.hooks = hooks;
  }
  static async join(
    url: string,
    code: string,
    nickname: string,
    save?: (member: Config) => Promise<void>,
  ): Promise<Config> {
    const server = endpoint(url);
    if (!isText(nickname, 64) || !isText(code, 128))
      throw Error("Enter your nickname and an invitation code.");
    const fingerprint = await hash(
      new TextEncoder().encode(JSON.stringify([server, code.trim()])).buffer,
    );
    const result =
      inflight.get(fingerprint) ??
      redeemInvitation(server, code.trim(), nickname, fingerprint);
    inflight.set(fingerprint, result);
    try {
      const member = await result;
      await save?.(member);
      joinClaims.delete(fingerprint);
      return member;
    } finally {
      inflight.delete(fingerprint);
    }
  }
  private get signal() {
    return this.lifetime.signal;
  }
  private get scope() {
    if (!this.config.projectId) throw Error("Connect to a project first.");
    return "projects/" + this.config.projectId + "/";
  }
  private report() {
    const status =
      this.session && this.pendingError ? this.pendingError : this.connection;
    if (!this.signal.aborted && status !== this.lastStatus) {
      this.lastStatus = status;
      this.hooks.onStatus?.(status);
    }
  }
  private async json<T>(
    path: string,
    method = "GET",
    data?: unknown,
    timeout = 15000,
  ): Promise<T> {
    if (path !== "session" && !this.session)
      throw new HttpError(503, "Waiting for a compatible server connection.");
    if (method !== "GET" && !path.startsWith("projects/"))
      await checkServer(this.config.url, this.signal);
    const res = await request(
      this.base + path,
      { method, body: data === undefined ? undefined : JSON.stringify(data) },
      this.config.key,
      this.signal,
      timeout,
    );
    if (this.session && path.startsWith("projects/") && method === "GET")
      this.session.version = serverVersion(res.headers);
    return res.json();
  }
  async checkSignIn(expected?: Session) {
    await checkServer(this.config.url, this.signal);
    if (expected) {
      const current = await request(
        this.base + "instance",
        {},
        undefined,
        this.signal,
      );
      if (
        !isId(expected.instance) ||
        (await current.json()).instance !== expected.instance
      )
        throw new HttpError(
          409,
          "Server identity changed. Reopen Server projects.",
        );
    }
    const state = await this.json<Session>("session");
    if (!state?.version || !compatible(state.version))
      throw new ProtocolError(
        validVersion(state?.version) ? state.version : undefined,
      );
    if (
      !isId(state?.project?.id) ||
      !isText(state.project.name, 96) ||
      typeof state.project.repo !== "string" ||
      typeof state.owner !== "boolean" ||
      typeof state.storage !== "string" ||
      (state.serverId !== undefined && !isId(state.serverId)) ||
      (this.config.serverId && this.config.serverId !== state.serverId) ||
      (expected &&
        (!isId(expected.serverId) ||
          !isId(expected.keyId) ||
          expected.serverId !== state.serverId ||
          expected.instance !== state.instance ||
          expected.keyId !== state.keyId)) ||
      (this.config.projectId && state.project.id !== this.config.projectId)
    )
      throw new HttpError(
        409,
        "Server identity does not match the linked project.",
      );
    return state;
  }
  private async authenticate(expected?: Session) {
    const state = await this.checkSignIn(expected);
    this.config.projectId = state.project.id;
    if (state.serverId) this.config.serverId = state.serverId;
    this.session = state;
    return state;
  }
  async verifyOwner() {
    const state = await this.authenticate();
    if (!state.owner)
      throw new HttpError(403, "Only the server owner can invite teammates.");
    return state.project;
  }
  start(
    after = 0,
    cursorProject?: string,
    requireOnline = false,
    expected?: Session,
  ): Promise<Session> {
    if (!Number.isSafeInteger(after) || after < 0)
      return Promise.reject(Error("Invalid sync cursor."));
    if (this.signal.aborted) return Promise.reject(Error("Client stopped."));
    this.startPromise ??= this.open(
      after,
      cursorProject,
      requireOnline,
      expected,
    ).catch((error) => {
      this.startPromise = undefined;
      this.connection = failure(error);
      this.report();
      throw error;
    });
    return this.startPromise;
  }
  private async open(
    after: number,
    cursorProject?: string,
    requireOnline = false,
    expected?: Session,
  ) {
    this.report();
    let state: Session;
    try {
      state = await this.authenticate(expected);
    } catch (error) {
      const id = this.config.projectId;
      if (
        requireOnline ||
        expected ||
        !id ||
        this.signal.aborted ||
        (error instanceof HttpError && error.code < 500 && error.code !== 426)
      )
        throw error;
      state = {
        version: error instanceof ProtocolError ? error.server : undefined,
        project: { id, name: "Offline", repo: "" },
        owner: false,
        storage: "Offline",
      };
      this.connection = failure(error);
      this.report();
    }
    if (requireOnline) await this.hooks.beforeSync?.(state);
    this.signal.throwIfAborted();
    const keyHash = await queueIdentity(this.config);
    this.config.queueId = keyHash;
    this.queue = new Outbox(
      JSON.stringify([
        this.base,
        state.project.id,
        this.profile.deviceId,
        keyHash,
      ]),
    );
    await this.queue.count();
    this.signal.throwIfAborted();
    if (typeof window !== "undefined")
      window.addEventListener("online", this.retryNow, { signal: this.signal });
    void this.readLoop(
      cursorProject && state.project.id !== cursorProject ? 0 : after,
      state,
    );
    void this.beatLoop();
    this.flush();
    return state;
  }
  stop() {
    if (this.signal.aborted) return;
    this.lifetime.abort();
    this.leave();
    this.showPeers([]);
    this.hooks.onStatus?.("Disconnected");
  }
  private showPeers(peers: Presence[], serverTime?: number) {
    clearTimeout(this.expiry);
    const now = Date.now();
    const current = peers.map((p) => ({
      ...p,
      files: p.files?.filter(presencePath),
      seen:
        now - (serverTime === undefined ? 0 : Math.max(0, serverTime - p.seen)),
    }));
    const refresh = () => {
      const time = Date.now();
      const live = current.filter((p) => p.seen + PRESENCE_TTL > time);
      this.hooks.onPeers?.(live);
      if (live.length && !this.signal.aborted)
        this.expiry = setTimeout(
          refresh,
          Math.min(...live.map((p) => p.seen + PRESENCE_TTL - time)),
        );
    };
    refresh();
  }
  leave() {
    if (this.current && this.session) {
      void request(
        this.base + this.scope + "presence/" + this.profile.deviceId,
        { method: "DELETE" },
        this.config.key,
        undefined,
        4000,
      ).catch(() => {});
    }
    this.current = undefined;
    this.changed = false;
    this.lastPresence = "";
  }
  private async eventFeed(cursor: number, revision: string) {
    const url =
      this.scope +
      "events?after=" +
      cursor +
      "&revision=" +
      encodeURIComponent(revision);
    if (!revision) return this.json<Feed>(url);
    const origin = new URL(this.base).origin;
    const active = longPolls.get(origin) ?? 0;
    if (active >= maxLongPollsPerOrigin) {
      await pause(this.signal, 2000);
      this.signal.throwIfAborted();
      return this.json<Feed>(url);
    }
    longPolls.set(origin, active + 1);
    try {
      return await this.json<Feed>(url + "&wait=20", "GET", undefined, 35000);
    } finally {
      const count = longPolls.get(origin)! - 1;
      if (count) longPolls.set(origin, count);
      else longPolls.delete(origin);
    }
  }
  private async readLoop(cursor: number, state: Session) {
    let revision = "",
      recovering = false,
      attempt = 0;
    while (!this.signal.aborted) {
      let wake = this.wake.signal;
      try {
        if (!this.session) {
          this.session = Object.assign(state, await this.authenticate());
          if (this.pendingError === offline) this.retryNow();
          wake = this.wake.signal;
          this.flush();
        }
        const data = await this.eventFeed(cursor, revision);
        if (this.signal.aborted) return;
        if (!this.session) continue;
        const received = Date.now();
        if (
          !Array.isArray(data.events) ||
          data.events.some(
            (event, i) =>
              !Number.isSafeInteger(event?.seq) ||
              event.seq <= (i ? data.events[i - 1].seq : cursor),
          )
        )
          throw Error("Invalid event sequence.");
        if (data.events.length) {
          await this.hooks.onEvents?.(data.events);
          cursor = data.events[data.events.length - 1].seq;
        }
        if (this.signal.aborted) return;
        if (isText(data.projectName, 96)) {
          state.project.name = data.projectName;
          this.hooks.onProjectName?.(data.projectName);
        }
        if (Array.isArray(data.peers))
          this.showPeers(
            data.peers.filter(
              (p) =>
                validPresence(p) &&
                (!p.keyId || isId(p.keyId)) &&
                (!p.label || isText(p.label, 128)) &&
                Number.isFinite(p.seen) &&
                (p.deviceId !== this.profile.deviceId ||
                  p.keyId !== state.keyId),
            ),
            Number.isFinite(data.serverTime)
              ? data.serverTime! + Math.max(0, Date.now() - received)
              : undefined,
          );
        revision = data.more ? "" : data.revision;
        if (!data.more) this.hooks.onCaughtUp?.();
        if (recovering) this.hooks.onRecovered?.();
        recovering = false;
        attempt = 0;
        this.connection = "Connected";
        this.report();
      } catch (error) {
        if (this.signal.aborted) return;
        revision = "";
        recovering = true;
        this.session = undefined;
        if (error instanceof ProtocolError) {
          state.version = error.server;
          this.pendingError = "";
        }
        this.showPeers([]);
        this.connection = failure(error);
        this.report();
        attempt = await this.backoff("connection", attempt, error, wake);
      }
    }
  }
  presence(data: PresenceInput) {
    if (this.signal.aborted) return;
    const fraction = (v?: number) =>
      this.config.shareCursor === true && v !== undefined && Number.isFinite(v)
        ? Math.max(0, Math.min(v, 1))
        : undefined;
    data = {
      branch: data.branch,
      thread: data.thread,
      x: fraction(data.x),
      y: fraction(data.y),
      typing:
        this.config.shareTyping === true
          ? data.typing?.slice(0, 2048)
          : undefined,
      files:
        this.config.shareFilenames !== true
          ? undefined
          : data.files?.filter(presencePath).slice(0, 128),
    };
    if (!validPresence({ ...data, ...this.profile }))
      throw Error("Invalid presence data.");
    const raw = JSON.stringify(data);
    if (raw === this.lastPresence) return;
    this.lastPresence = raw;
    if (data.files && new Blob([raw]).size > 30000) {
      const files = data.files;
      while (files.length && new Blob([JSON.stringify(data)]).size > 30000)
        files.splice(Math.floor(files.length / 2));
    }
    this.current = data;
    this.changed = true;
  }
  private async beatLoop() {
    let next = 0,
      retry = 250;
    while (!this.signal.aborted) {
      if (
        this.current &&
        this.session &&
        (this.changed || Date.now() >= next)
      ) {
        this.changed = false;
        try {
          await this.json(
            this.scope + "presence",
            "POST",
            { ...this.current, ...this.profile },
            5000,
          );
          retry = 250;
          next = Date.now() + 10000;
        } catch {
          next = Date.now() + retry;
          retry = Math.min(5000, 2 * retry);
        }
      }
      await pause(this.signal, this.changed ? 80 : 150);
    }
  }
  private async ready() {
    if (!this.queue) await this.start();
    this.signal.throwIfAborted();
    return this.queue!;
  }
  async pending() {
    return (await this.ready()).count();
  }
  async queueSummary() {
    return (await this.ready()).summary();
  }
  async failed() {
    return (await this.ready()).failed();
  }
  async resolveFailed(seq: number, retry: boolean) {
    await (await this.ready()).resolve(seq, retry);
    if (retry) this.flush();
  }
  async publish(
    kind: string,
    payload: unknown,
    where: Location,
  ): Promise<string> {
    const event: WriteEvent = {
      ...this.profile,
      ...where,
      id: crypto.randomUUID(),
      kind,
      payload,
    };
    if (!validEvent(event)) throw Error("Invalid event.");
    const body = JSON.stringify(event);
    if (new Blob([body]).size > MAX_EVENT)
      throw Error("Event too large. Upload files separately.");
    const queue = await this.ready();
    await queue.enqueue({ type: "event", body });
    this.flush();
    return event.id;
  }
  async upload(blob: Blob): Promise<{ id: string }> {
    if (blob.size > MAX_FILE) throw Error("File exceeds the 64 MiB limit.");
    const id = await hash(await blob.arrayBuffer());
    const queue = await this.ready();
    await queue.enqueue({ type: "file", id, blob });
    this.flush();
    return { id };
  }
  get receiving() {
    return this.transfers.size;
  }
  retrieve(id: string): Promise<Blob> {
    const active = this.transfers.get(id);
    if (active) return active;
    const transfer = this.retrieveWithRetry(id).finally(() =>
      this.transfers.delete(id),
    );
    this.transfers.set(id, transfer);
    return transfer;
  }
  private async retrieveWithRetry(id: string) {
    if (this.active >= 3)
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      for (let attempt = 0; ; attempt++) {
        this.signal.throwIfAborted();
        try {
          return await this.download(id);
        } catch (error) {
          if (
            attempt >= 2 ||
            (error instanceof HttpError && error.code === 404)
          )
            throw error;
          await pause(this.signal, delay(attempt));
        }
      }
    } finally {
      const resume = this.waiting.shift();
      if (resume) resume();
      else this.active--;
    }
  }
  async download(id: string): Promise<Blob> {
    if (!isFileId(id)) throw Error("Invalid file ID.");
    const res = await request(
      this.base + this.scope + "files/" + id,
      {},
      this.config.key,
      this.signal,
      180000,
    );
    const blob = await res.blob();
    if (blob.size > MAX_FILE || (await hash(await blob.arrayBuffer())) !== id)
      throw Error("Invalid file checksum.");
    this.received(id);
    return blob;
  }
  private flush() {
    this.dirty = true;
    if (!this.sending && this.session && !this.signal.aborted)
      void this.drain();
  }
  private async drain() {
    this.sending = true;
    let attempt = 0;
    try {
      while (!this.signal.aborted && this.session) {
        this.dirty = false;
        const wake = this.wake.signal;
        let item: Awaited<ReturnType<Outbox["first"]>>;
        try {
          item = await this.queue!.first();
          if (!item) {
            this.pendingError = "";
            this.report();
            break;
          }
          if (!this.session) break;
          if (item.type === "event") {
            const response = await request(
              this.base + this.scope + "events",
              { method: "POST", body: item.body },
              this.config.key,
              this.signal,
            );
            const ack = await response.json();
            if (!Number.isSafeInteger(ack?.seq) || ack.seq <= 0)
              throw Error("Invalid event receipt.");
          } else {
            const response = await request(
              this.base + this.scope + "files/" + item.id,
              { method: "PUT", body: item.blob },
              this.config.key,
              this.signal,
              180000,
            );
            const ack = await response.json();
            if (ack?.id !== item.id || ack.size !== item.blob.size)
              throw Error("Invalid media receipt.");
            this.received(item.id);
          }
          await this.queue!.remove(item.seq);
          attempt = 0;
          this.pendingError = "";
          this.report();
        } catch (error) {
          if (this.signal.aborted) return;
          if (error instanceof HttpError && error.code === 426) {
            if (this.session && error instanceof ProtocolError)
              this.session.version = error.server;
            this.pendingError = "";
            this.connection = failure(error);
            this.session = undefined;
            this.report();
            break;
          }
          if (
            item &&
            error instanceof HttpError &&
            error.code >= 400 &&
            error.code < 500 &&
            ![401, 403, 408, 425, 429].includes(error.code)
          ) {
            try {
              const rejected = await this.queue!.reject(
                item,
                error.code + ": " + error.message,
              );
              if (rejected)
                this.hooks.onRejected?.(
                  item.type === "event" ? JSON.parse(item.body).id : undefined,
                );
              this.pendingError = "";
              this.report();
              attempt = 0;
              continue;
            } catch {
              this.pendingError = "Failed to save rejected sync item.";
              this.report();
              await pause(this.signal, delay(attempt++));
              continue;
            }
          }
          this.pendingError = failure(error);
          this.report();
          attempt = await this.backoff("pendingError", attempt, error, wake);
        }
      }
    } finally {
      this.sending = false;
      if (this.dirty) this.flush();
    }
  }
  async publishBuild(
    file: File,
    revision: string,
    days: number,
    signal: AbortSignal,
    progress: (n: number) => void,
  ) {
    const { name, parts } = await uploadBuild(
      file,
      this.base + this.scope + "parts/",
      this.config.key,
      AbortSignal.any([signal, this.signal]),
      progress,
    );
    const { token, id } = await this.json<{ token: string; id: string }>(
      "playtests",
      "POST",
      {
        name,
        revision,
        days,
        parts,
      },
    );
    return { id, url: this.base + "playtests/" + token };
  }
  builds() {
    return this.json<
      {
        id: string;
        name: string;
        revision: string;
        expires: number;
        bytes: number;
        downloads: number;
      }[]
    >("playtests");
  }
  revokeBuild(id: string) {
    return this.json("playtests/" + encodeURIComponent(id), "DELETE");
  }
  storage() {
    return this.json<StorageStatus>("storage");
  }
  storageUsage() {
    return this.json<StorageUsage>("storage/usage");
  }
  configureStorage(input: StorageConfig) {
    return this.json<StorageStatus>("storage/remote", "PUT", input, 45000);
  }
  forgetStorage() {
    return this.json<StorageStatus>("storage/remote", "DELETE");
  }
  migrateStorage(target: Backend) {
    return this.json<StorageStatus>("storage/migrate", "POST", { target });
  }
  cancelMigration() {
    return this.json<StorageStatus>("storage/cancel", "POST");
  }
  keys() {
    return this.json<AccessKey[]>("keys");
  }
  createKey(label: string, key?: string) {
    return this.json<{ id: string; key: string }>("keys", "POST", {
      label,
      key,
    });
  }
  revoke(id: string) {
    if (!isId(id)) throw Error("Invalid key ID.");
    return this.json<{ removed: boolean }>("keys/" + id, "DELETE");
  }
  invite(label: string) {
    return this.json<{ code: string; expires: number }>("invites", "POST", {
      label,
    });
  }
}
