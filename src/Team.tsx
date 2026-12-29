import { useEffect, useRef, useState } from "react";
import { PublishCopy } from "./ProjectCopy";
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
  SyncClient,
  checkServer,
  VersionUnavailable,
  projects,
  directory as readDirectory,
  projectUrl,
  HttpError,
  type DirectoryProject,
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
  connect: (config: Config, explicitKey: boolean) => Promise<void>;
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
type PresenceOptions = Pick<
  Config,
  "shareTyping" | "shareCursor" | "shareFilenames"
>;
function SharingOptions({
  value,
  change,
}: {
  value: PresenceOptions;
  change: (options: PresenceOptions) => void;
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
      <label className="row">
        <input
          type="checkbox"
          style={{ width: 15 }}
          checked={!!value.shareFilenames}
          onChange={(e) =>
            change({ ...value, shareFilenames: e.target.checked })
          }
        />
        Share changed filenames with teammates
      </label>
      <small>
        Shows up to 80 changed project-relative paths, including new files. Some
        sensitive names are excluded. This applies while online. Private chats
        hide paths, typing and cursor. After a private run, filenames stay
        hidden until this workspace is clean.
      </small>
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
  connect,
  disconnect,
  notify,
}: Props) {
  const [address, setAddress] = useState(
    config?.url || "http://127.0.0.1:4320",
  );
  const [nickname, setNickname] = useState(config?.nickname || "");
  const [options, setOptions] = useState<PresenceOptions>({
    shareTyping: config?.shareTyping,
    shareCursor: config?.shareCursor,
    shareFilenames: config?.shareFilenames,
  });
  const [auth, setAuth] = useState<"key" | "code">("key");
  const [secret, setSecret] = useState("");
  const [owner, isOwner] = useState(false);
  const [directory, list] = useState<DirectoryProject[]>();
  const [target, choose] = useState("");
  const [name, rename] = useState(projectName || "");
  const [repo, remote] = useState("");
  function reset() {
    list(undefined);
    choose("");
    setError("");
  }
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(0);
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
      Promise.all([client.pending(), client.failed()])
        .then(([n, rejected]) => {
          if (active) {
            setFailed(rejected);
            setPending(n);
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
    setBusy(true);
    setError("");
    try {
      let next = config;
      if (!next) {
        if (!accepted)
          throw Error("Review the sharing notice before connecting.");
        if (auth === "code") {
          next = await SyncClient.join(address, secret, nickname.trim());
          setAuth("key");
          setSecret(next.key);
        } else {
          if (!directory) {
            try {
              const {
                projects: all,
                owner,
                emptyRoot,
              } = await readDirectory(address, secret.trim());
              const rows = all.filter((p) => p.id !== emptyRoot);
              isOwner(owner);
              list(rows);
              choose(
                rows.find((p) => p.path && address.endsWith(p.path))?.id ||
                  (owner ? "new" : ""),
              );
              return;
            } catch (e) {
              if (!(e instanceof HttpError && e.code === 404)) throw e;
            }
          }
          let selected = directory?.find((p) => p.id === target);
          if (directory && target === "new") {
            [selected] = await projects(address, secret.trim(), {
              name: name.trim(),
              repo: repo.trim(),
            });
            list([...directory, selected]);
            choose(selected.id);
          }
          if (directory && !selected) throw Error("Choose a project.");
          next = {
            url: projectUrl(address, selected?.path),
            projectId: selected?.id,
            key: secret.trim(),
            nickname: nickname.trim(),
          };
        }
      }
      await connect(
        { ...next, ...options, nickname: nickname.trim() },
        !config && auth === "key",
      );
      setSecret("");
      reset();
      setAccepted(false);
      notify("Sync settings saved");
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setError(await connectionError(e));
    } finally {
      setBusy(false);
    }
  }
  const identity = (
    <>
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
    </>
  );
  const leave = () => {
    select([]);
    setFailed([]);
    setLeaving(false);
    setSecret("");
    setAccepted(false);
    setError("");
    disconnect();
    reset();
  };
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
            <p style={muted}>
              {pending} pending uploads or messages
              {receiving > 0 ? " / " + receiving + " downloading" : ""}
            </p>
            {session?.owner && !session.project.repo && workspace && (
              <PublishCopy
                key={session.project.id}
                root={workspace.key}
                config={config}
                project={session.project}
              />
            )}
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
                <button className="outline" disabled={busy || !nickname.trim()}>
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
            <OwnerTools client={client} notify={notify} />
          )}
          {leaving ? (
            <div>
              <p>
                Disconnect from sync? Shared copies remain on the server.
                Pending uploads stay on this device. Reconnect this project and
                confirm the sign-in to resume them.
              </p>
              <div className="row">
                <button onClick={() => setLeaving(false)}>Cancel</button>
                <button className="outline" onClick={leave}>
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
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p>
            Connect an optional team server to this project. You can keep
            working locally without one.
          </p>
          <label>
            Server address
            <input
              required
              type="url"
              autoComplete="off"
              value={address}
              onChange={(e) => {
                reset();
                setAddress(e.target.value);
              }}
            />
          </label>
          <VersionCheck key={address} address={address} />
          <div className="row">
            <button
              type="button"
              className={auth === "key" ? "outline" : ""}
              aria-pressed={auth === "key"}
              onClick={() => {
                setAuth("key");
                reset();
                setSecret("");
              }}
            >
              <KeyRound />
              API key
            </button>
            <button
              type="button"
              className={auth === "code" ? "outline" : ""}
              aria-pressed={auth === "code"}
              onClick={() => {
                setAuth("code");
                reset();
                setSecret("");
              }}
            >
              <Link2 />
              Invitation code
            </button>
          </div>
          <input
            aria-label={auth === "code" ? "Invitation code" : "API key"}
            type="password"
            autoComplete="off"
            required
            maxLength={256}
            placeholder={
              auth === "code"
                ? "Paste a one-time invitation"
                : "Paste a member or owner key"
            }
            value={secret}
            onChange={(e) => {
              reset();
              setSecret(e.target.value);
            }}
          />
          {identity}
          {auth === "key" && accepted && secret.trim() && !directory && (
            <Diagnostics
              config={{ url: address, key: secret.trim(), nickname }}
              pending={0}
              failed={0}
            />
          )}
          {directory && auth === "key" && (
            <>
              <label>
                Server project
                <select
                  autoFocus
                  value={target}
                  onChange={(e) => choose(e.target.value)}
                >
                  {!owner && (
                    <option value="" disabled>
                      {directory.length
                        ? "Select a project"
                        : "Ask the owner to share a project"}
                    </option>
                  )}
                  {owner && <option value="new">Create a new project</option>}
                  {directory.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {target === "new" ? (
                <>
                  <label>
                    Project name
                    <input
                      required
                      maxLength={96}
                      value={name}
                      onChange={(e) => rename(e.target.value)}
                    />
                  </label>
                  <label>
                    Git remote (optional)
                    <input
                      placeholder="https://github.com/team/game.git"
                      value={repo}
                      onChange={(e) => remote(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <small>
                  {directory.find((p) => p.id === target)?.repo ||
                    "No remote configured"}
                </small>
              )}
            </>
          )}
          <p style={muted}>
            This advanced connection converts the current profile to a shared
            project. To keep a separate personal profile, use Server projects
            instead. Share new team messages, agent activity, attached files,
            tasks, actions, docs, handoffs, asset license notes, preferences,
            workspace titles, branch names, commit IDs and presence with this
            server. Sharing a revision also sends the selected conversation and
            its attachments, including earlier messages. Shared history is
            visible to everyone with a server key. Messages and command output
            can include local paths and personal information. Your API key is
            stored on this device in IndexedDB to reconnect. Use New private
            chat to keep a conversation out of team sync.
          </p>
          <label className="row">
            <input
              style={{ width: 15 }}
              required
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            I trust this server and agree to share these updates.
          </label>
          <button
            className="primary"
            disabled={busy || !accepted || !secret.trim() || !nickname.trim()}
          >
            {busy
              ? "Connecting..."
              : auth === "key" && !directory
                ? "Choose project"
                : target === "new"
                  ? "Create and connect"
                  : "Connect"}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
