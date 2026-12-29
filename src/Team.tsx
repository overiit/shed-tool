import { useEffect, useRef, useState } from "react";
import { confirmAction } from "./confirm";
import { call } from "./native";
import {
  base,
  invitationAddress,
  privateAddress,
  localAddress,
  inviteLink,
} from "./hosts";
import { Storage } from "./Storage";
import { Diagnostics, Playtests } from "./ServerTools";
import { describeVersion, compatible } from "../sync/version";
import type { Workspace } from "./session";
import type { FailedItem } from "../sync/outbox";
import { Clipboard, KeyRound, Link2, RefreshCw, Users } from "lucide-react";
import {
  type SyncClient,
  checkServer,
  VersionUnavailable,
  type AccessKey,
  type Config,
  type Presence,
  type Session,
} from "../sync/client";

type Props = {
  revision?: string;
  projectName?: string;
  workspace?: Workspace;
  client?: SyncClient;
  config?: Config;
  session?: Session;
  status: string;
  peers: Presence[];
  locked?: boolean;
  lockInvite?: (pending: boolean) => void;
  openServers: () => void;
  connect: (config: Config) => Promise<void>;
  disconnect: () => void;
  notify: (message: string) => void;
};

type Grant = {
  kind: "Invitation" | "API key";
  value: string;
  address?: string;
  expires?: number;
};
const muted = { color: "var(--muted)", fontSize: 12, lineHeight: 1.55 };
const fieldset = { border: 0, margin: 0, padding: 0, minWidth: 0 };
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
export async function connectionError(error: unknown) {
  if (!(error instanceof VersionUnavailable)) return errorText(error);
  const result = await call<{ status: number; same: boolean }>(
    "sync",
    ".",
    "diagnose",
    { url: error.url },
  ).catch(() => null);
  if (!result) return error.message;
  const { status, same } = result;
  if (status >= 300 && status < 400) {
    return same
      ? `Redirect loop (HTTP ${status}). The version URL redirects to itself. Check proxy HTTPS rules. With Cloudflare, use Full (strict) with a valid origin certificate.`
      : `The server redirected the version check (HTTP ${status}). Enter the final server address and check proxy login rules.`;
  }
  if (status === 200)
    return "The host responds, but Shed cannot read the version. Check CORS, allowed origins and proxy access rules.";
  return `Version check returned HTTP ${status}. Check the proxy and sync service port.`;
}
function VersionCheck({ address }: { address: string }) {
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="row wrap">
      <small className="grow" style={muted} aria-live="polite">
        {result || describeVersion()}
      </small>
      <button
        type="button"
        className="outline"
        disabled={busy || !address.trim()}
        onClick={async () => {
          setBusy(true);
          try {
            setResult(describeVersion(await checkServer(address)));
          } catch (error) {
            setResult(await connectionError(error));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Checking..." : "Check compatibility"}
      </button>
    </div>
  );
}
function SharingOptions({
  value,
  change,
}: {
  value: Pick<Config, "shareTyping" | "shareCursor">;
  change: (options: Pick<Config, "shareTyping" | "shareCursor">) => void;
}) {
  return (
    <div>
      <label className="row">
        <input
          style={{ width: 15 }}
          type="checkbox"
          checked={!!value.shareCursor}
          onChange={(e) => change({ ...value, shareCursor: e.target.checked })}
        />
        Share my cursor
      </label>
      <label className="row">
        <input
          style={{ width: 15 }}
          type="checkbox"
          checked={!!value.shareTyping}
          onChange={(e) => change({ ...value, shareTyping: e.target.checked })}
        />
        Show teammates my unsent text while typing
      </label>
    </div>
  );
}

export function OwnerTools({
  client,
  notify,
  compact = false,
  lockInvite,
  holdUntilDone = false,
}: {
  holdUntilDone?: boolean;
  compact?: boolean;
  lockInvite?: (pending: boolean) => void;
  client: SyncClient;
  notify: Props["notify"];
}) {
  const [keys, setKeys] = useState<AccessKey[]>([]);
  const [label, setLabel] = useState("");
  const [mode, setMode] = useState<Grant["kind"]>("Invitation");
  const [custom, setCustom] = useState("");
  const local = localAddress(client.config.url);
  const [domain, setDomain] = useState("");
  const check = useRef<AbortController>(undefined);
  const [issued, setIssued] = useState<Grant>();
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    if (!compact) setKeys(await client.keys());
  };
  useEffect(() => {
    void refresh().catch((e) => setError(errorText(e)));
    return () => check.current?.abort();
  }, [client, compact]);
  async function run(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    lockInvite?.(true);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
      lockInvite?.(false);
      setBusy(false);
      return;
    }
    if (!holdUntilDone) lockInvite?.(false);
    try {
      await refresh();
    } catch (e) {
      setError("Saved, but the list could not be refreshed. " + errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function issue() {
    if (mode === "Invitation") {
      const controller = (check.current = new AbortController());
      const address = await invitationAddress(
        client.config.url,
        domain,
        controller.signal,
      );
      controller.signal.throwIfAborted();
      const { code, expires } = await client.invite(label.trim());
      setIssued({ kind: mode, value: code, expires, address });
    } else {
      const { key } = await client.createKey(label.trim(), custom || undefined);
      setIssued({ kind: mode, value: key });
    }
    setLabel("");
    setCustom("");
  }
  const [manualLink, showLink] = useState(false);
  const link = issued?.expires
    ? inviteLink(issued.address || client.config.url, issued.value)
    : "";
  const copy = async (
    value: string,
    message = "Copied. Share it privately.",
  ) => {
    try {
      await navigator.clipboard.writeText(value);
      setError("");
      showLink(false);
      notify(message);
    } catch {
      if (value === link) showLink(true);
      setError("Clipboard unavailable. Select the text and copy it manually.");
    }
  };
  return (
    <section
      className="inviteMember"
      style={
        compact
          ? undefined
          : { borderTop: "1px solid var(--line)", paddingTop: 16 }
      }
    >
      <h3 className="row">
        <Users />
        Invite a teammate
      </h3>
      <p style={muted}>
        Members can view and update every project on this server. Only the owner
        can add a project.
      </p>
      {local && !issued && (
        <p className="localWarning">
          This address works only on this computer. To invite someone elsewhere,
          use a server with a public HTTPS address.
        </p>
      )}
      {issued ? (
        <div>
          <p>
            {issued.kind}
            {issued.expires
              ? " expires " + new Date(issued.expires).toLocaleString()
              : ""}
          </p>
          <code style={{ userSelect: "all" }}>{issued.value}</code>
          {manualLink && (
            <label>
              Invitation link
              <input
                readOnly
                value={link}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
          )}
          {issued.address && (
            <div className={localAddress(issued.address) ? "localWarning" : ""}>
              {localAddress(issued.address)
                ? "This link works only on this computer."
                : "Invitation for " + base(issued.address)}
            </div>
          )}
          <p style={muted}>
            {issued.address && privateAddress(issued.address)
              ? "This link may require your network or VPN. Share it privately."
              : issued.address && localAddress(issued.address)
                ? "To invite another computer, first set up an HTTPS address."
                : issued.expires
                  ? "Send the link privately. Paste it in Server projects on the receiving device."
                  : "Save the key and server address privately before leaving this screen."}
          </p>
          <div className="row wrap">
            {!compact && (
              <button
                className="outline"
                onClick={() => copy(issued.address || client.config.url)}
              >
                <Clipboard />
                Address
              </button>
            )}
            {issued.expires && (
              <button className="primary" onClick={() => copy(link)}>
                <Link2 /> Copy invitation link
              </button>
            )}
            <button
              className={issued.expires ? "" : "primary"}
              onClick={() => copy(issued.value)}
            >
              <Clipboard />
              Copy {issued.expires ? "code" : "key"}
            </button>
            <button
              onClick={() => {
                setDomain("");
                setIssued(undefined);
                showLink(false);
                if (holdUntilDone) lockInvite?.(false);
                setError("");
              }}
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(issue);
          }}
        >
          <label>
            Member label
            <input
              required
              maxLength={64}
              placeholder="Playtest reviewer"
              value={label}
              disabled={busy}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          {!compact && (
            <label>
              Access method
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as Grant["kind"])}
              >
                <option value="Invitation">
                  Single-use code, valid for 24 hours
                </option>
                <option value="API key">Member API key</option>
              </select>
            </label>
          )}
          {mode === "API key" && (
            <label>
              Custom key (optional)
              <input
                type="password"
                autoComplete="new-password"
                placeholder="Leave blank to generate a random key"
                minLength={24}
                maxLength={256}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            </label>
          )}
          {mode === "Invitation" && (
            <details
              onToggle={(e) => {
                if (!e.currentTarget.open && !busy) {
                  setDomain("");
                  setError("");
                }
              }}
            >
              <summary>Use an existing HTTPS address</summary>
              <label>
                Public server address
                <input
                  type="url"
                  disabled={busy}
                  value={domain}
                  onChange={(e) => {
                    setError("");
                    setDomain(e.target.value);
                  }}
                  placeholder="https://sync.example.com"
                />
              </label>
              <small>
                For a domain you already set up. Shed checks that it reaches
                this server from your computer without sending the owner key.
                Teammates still need network access.
              </small>
            </details>
          )}
          <button className="primary" disabled={busy || !label.trim()}>
            <KeyRound />
            {busy
              ? "Please wait..."
              : mode === "Invitation"
                ? "Create invitation"
                : "Create API key"}
          </button>
        </form>
      )}
      {!compact && (
        <>
          <div className="row" style={{ marginTop: 16 }}>
            <strong className="grow">Member keys ({keys.length})</strong>
            <button
              title="Refresh keys"
              disabled={busy}
              onClick={() => run(async () => {})}
            >
              <RefreshCw />
            </button>
          </div>
          {keys.map((k) => (
            <div key={k.id} className="row">
              <span className="grow" style={{ overflowWrap: "anywhere" }}>
                {k.label} <small style={muted}>{k.id.slice(0, 8)}</small>
              </span>
              <button
                title={"Copy member ID for " + k.label}
                onClick={() => void copy(k.id, "Member ID copied")}
              >
                <Clipboard />
              </button>
              {confirm === k.id ? (
                <>
                  <button onClick={() => setConfirm("")}>Cancel</button>
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await client.revoke(k.id);
                        setConfirm("");
                        notify("Member key revoked");
                      })
                    }
                  >
                    Confirm revoke
                  </button>
                </>
              ) : (
                <button disabled={busy} onClick={() => setConfirm(k.id)}>
                  Revoke
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function Team({
  revision,
  projectName,
  workspace,
  client,
  config,
  session,
  status,
  peers,
  locked,
  lockInvite,
  openServers,
  connect,
  disconnect,
  notify,
}: Props) {
  const previous = workspace?.p.previousLink;
  const [nickname, setNickname] = useState(config?.nickname || "");
  const [options, setOptions] = useState<
    Pick<Config, "shareTyping" | "shareCursor">
  >({ shareTyping: config?.shareTyping, shareCursor: config?.shareCursor });
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [{ pending, files }, setQueue] = useState({ pending: 0, files: 0 });
  const updates = pending - files;
  const [failed, setFailed] = useState<FailedItem[]>([]);
  const [selected, select] = useState<string[]>([]);
  const local = workspace?.localEntries() || [];
  const downloads = workspace?.pendingMedia() || [];
  async function resolve(item: FailedItem, retry: boolean) {
    if (
      !client ||
      (!retry &&
        !(await confirmAction(
          "Discard this rejected upload? This cannot be undone.",
        )))
    )
      return;
    try {
      await client.resolveFailed(item.seq, retry);
      setFailed(await client.failed());
    } catch (error) {
      setError(errorText(error));
    }
  }
  const [receiving, setReceiving] = useState(0);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!client || !session) return;
    let active = true;
    const refresh = () =>
      Promise.all([client.queueSummary(), client.failed()])
        .then(([summary, rejected]) => {
          if (active) {
            setFailed(rejected);
            setQueue(summary);
            setReceiving(client.receiving);
          }
        })
        .catch(() => {});
    void refresh();
    const timer = setInterval(refresh, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, session]);
  async function save() {
    if (busy || locked || !nickname.trim()) return;
    const link =
      config ||
      (previous?.projectId && secret.trim()
        ? { ...previous, key: secret.trim() }
        : undefined);
    if (!link) return;
    setBusy(true);
    lockInvite?.(true);
    setError("");
    try {
      await connect({ ...link, ...options, nickname: nickname.trim() });
      setSecret("");
      notify(config ? "Sync settings saved" : "Project reconnected");
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setError(await connectionError(e));
    } finally {
      lockInvite?.(false);
      setBusy(false);
    }
  }
  const identity = (
    <fieldset
      style={fieldset}
      disabled={busy || locked || (!!config && !config.projectId)}
    >
      <label>
        Nickname
        <input
          required
          autoComplete="nickname"
          maxLength={64}
          placeholder="Your display name"
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
        />
      </label>
      <SharingOptions value={options} change={setOptions} />
    </fieldset>
  );
  return (
    <div style={{ display: "grid", gap: 14, overflowWrap: "anywhere" }}>
      {downloads.length > 0 && (
        <section>
          <strong>Pending attachments</strong>
          <p style={muted}>
            Continue to keep downloaded files and skip the remaining ones on
            this device.
          </p>
          <div style={{ maxHeight: 180, overflowY: "auto" }}>
            {downloads.map((d) => (
              <div key={d.id} style={{ paddingBlock: 6 }}>
                <div>
                  {d.label}{" "}
                  <small>
                    {d.failed
                      ? "Unavailable"
                      : client
                        ? "Downloading"
                        : "Paused"}
                  </small>
                </div>
                <div className="row">
                  {d.retry && <button onClick={d.retry}>Retry</button>}
                  <button
                    onClick={async () => {
                      if (
                        await confirmAction(
                          "Continue without pending attachments for this update? The shared copies will stay on the server.",
                        )
                      )
                        d.skip();
                    }}
                  >
                    Continue without file
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {config ? (
        <>
          <section>
            <div className="row">
              <Link2 />
              <strong className="grow">
                {session?.project.name || "Shared project"}
              </strong>
              <span role="status" style={{ color: "var(--accent)" }}>
                {status}
              </span>
            </div>
            <p style={muted}>
              {config.url} {session?.owner ? "(owner)" : ""}
            </p>
            {session?.version ? (
              <small style={muted}>{describeVersion(session.version)}</small>
            ) : (
              <VersionCheck key={config.url} address={config.url} />
            )}
            {session?.version && !compatible(session.version) && (
              <p role="alert">
                Sync is paused. Queued work will retry when this server and app
                are compatible.
              </p>
            )}
            <div className="row">
              <span className="grow" style={muted}>
                {pending ? pending + " queued for upload" : "No queued uploads"}
                {files > 0 && (
                  <small style={{ display: "block" }}>
                    {updates > 0 &&
                      updates +
                        (updates === 1 ? " update and " : " updates and ")}
                    {files} {files === 1 ? "file" : "files"}
                  </small>
                )}
                {receiving > 0 ? " / " + receiving + " downloading" : ""}
              </span>
              {client && status.startsWith("Offline") && (
                <button className="outline" onClick={client.retryNow}>
                  Retry now
                </button>
              )}
            </div>
            <Diagnostics
              config={config}
              pending={pending}
              failed={failed.length}
            />
            {client && (
              <Playtests client={client} revision={revision} notify={notify} />
            )}
            {client && (
              <Storage
                client={client}
                owner={!!session?.owner}
                notify={notify}
              />
            )}
            {failed.length > 0 && (
              <section>
                <strong>Rejected uploads</strong>
                <p style={muted}>
                  Other updates continue. Retry files before messages that use
                  them. Showing up to 24 rejected items.
                </p>
                {failed.map((item) => (
                  <div key={item.seq} className="row">
                    <span className="grow">
                      {item.title}
                      <br />
                      <small>{item.reason}</small>
                    </span>
                    <button onClick={() => resolve(item, true)}>Retry</button>
                    <button onClick={() => resolve(item, false)}>
                      Discard
                    </button>
                  </div>
                ))}
              </section>
            )}
            {client && workspace && local.length > 0 && (
              <details>
                <summary>Share local changes ({local.length})</summary>
                <p style={muted}>
                  Selected changes are shared with all members. Selecting a
                  deletion removes the shared item for everyone.
                </p>
                <div style={{ maxHeight: 180, overflowY: "auto" }}>
                  {local.map((row) => (
                    <label key={row.id} className="row">
                      <input
                        type="checkbox"
                        style={{ width: 16 }}
                        checked={selected.includes(row.id)}
                        onChange={(e) =>
                          select(
                            e.target.checked
                              ? [...selected, row.id]
                              : selected.filter((id) => id !== row.id),
                          )
                        }
                      />
                      {row.deleted && <strong>Retry deletion</strong>}
                      {row.title} ({row.type}, {row.attachments.length} files)
                    </label>
                  ))}
                </div>
                <button
                  className="outline"
                  disabled={!selected.length}
                  onClick={() => {
                    const count = workspace.shareLocal(selected);
                    select([]);
                    notify("Queued " + count + " local items for sharing");
                  }}
                >
                  Share selected
                </button>
              </details>
            )}
            <details>
              <summary>Project details</summary>
              <p>Project ID</p>
              <code>
                {config.projectId ||
                  session?.project.id ||
                  "Waiting for connection"}
              </code>
              <p>Git remote</p>
              <code>{session?.project.repo || "No remote configured"}</code>
              <p style={muted}>
                Git transfers source files separately. Push a branch before a
                teammate continues your work.
              </p>
            </details>
            <details>
              <summary>Nickname and presence</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                {identity}
                {!config.projectId && (
                  <p role="status">
                    This server must verify the project ID before you can change
                    your profile. Check your connection and sign-in.
                  </p>
                )}
                <button
                  className="outline"
                  disabled={
                    locked || busy || !config.projectId || !nickname.trim()
                  }
                >
                  Save profile
                </button>
              </form>
            </details>
            <div style={{ marginTop: 14 }}>
              <strong>
                {status === "Connected"
                  ? "Online now (" + (peers.length + 1) + ")"
                  : "Project members"}
              </strong>
            </div>
            <p style={muted}>{config.nickname} (you)</p>
            {peers.map((p) => (
              <div className="row" key={p.keyId + "/" + p.deviceId}>
                <span className="grow">
                  {p.nickname} {p.label && <small>({p.label})</small>}
                </span>
                <small style={muted}>{p.branch}</small>
              </div>
            ))}
          </section>
          {client && session?.owner && (
            <fieldset disabled={busy} style={fieldset}>
              <OwnerTools
                key={client.config.url + "/" + session.project.id}
                client={client}
                lockInvite={lockInvite}

                notify={notify}
              />
            </fieldset>
          )}
          {leaving ? (
            <div>
              <p>
                Disconnect from sync? Shared copies remain on the server.
                Pending uploads stay on this device.{" "}
                {config.projectId
                  ? "Reconnect this project and confirm the sign-in to resume them."
                  : "This profile has no verified project ID. Shed cannot match pending uploads automatically if you disconnect."}
              </p>
              <div className="row">
                <button onClick={() => setLeaving(false)}>Cancel</button>
                <button
                  className="outline"
                  disabled={locked}
                  onClick={disconnect}
                >
                  Confirm disconnect
                </button>
              </div>
            </div>
          ) : (
            <button className="outline" onClick={() => setLeaving(true)}>
              Disconnect
            </button>
          )}
        </>
      ) : (
        <section>
          <h3>{previous ? "Sync is paused" : "Local project"}</h3>
          {previous ? (
            <>
              <strong>{projectName}</strong>
              <p style={muted}>
                <bdi dir="ltr">{base(previous.url)}</bdi>
              </p>
              <p>
                {previous.projectId
                  ? "Open the saved project in Server projects and choose Reconnect for this folder. Pending uploads stay here until you confirm the sign-in."
                  : "This profile has no saved project ID. Shed cannot resume its uploads automatically. If Server projects cannot list the project, ask the owner to update the server."}
              </p>
            </>
          ) : (
            <p>
              Join a team or share {projectName || "this project"}. Your local
              chats and tasks stay private. The team project opens separately
              and can use this folder.
            </p>
          )}
          <button
            className="primary"
            onClick={openServers}
            disabled={locked || busy}
          >
            <Link2 /> Open Server projects
          </button>
          {previous?.projectId && (
            <details
              style={{ marginTop: 16 }}
              onToggle={(e) => {
                if (!e.currentTarget.open) {
                  setSecret("");
                  setError("");
                }
              }}
            >
              <summary>Reconnect without a project list</summary>
              <p>
                For older servers only. Use your own key to resume this exact
                project. This saves the key on this device and resumes sharing
                with all members after confirmation.
              </p>
              <code style={{ display: "block" }}>
                <bdi dir="ltr">{previous.url}</bdi>
              </code>
              <small>Project ID {previous.projectId}</small>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <label>
                  API key
                  <input
                    required
                    disabled={busy}
                    type="password"
                    autoComplete="off"
                    maxLength={256}
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </label>
                {identity}
                <button
                  className="outline"
                  disabled={
                    locked || busy || !nickname.trim() || !secret.trim()
                  }
                >
                  {busy ? "Checking..." : "Review sign-in"}
                </button>
              </form>
            </details>
          )}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
