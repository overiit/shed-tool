import { useEffect, useRef, useState } from "react";
import { PublishCopy } from "./ProjectCopy";
import { confirmAction } from "./confirm";
import { connectionError, VersionCheck } from "./ConnectionCheck";
import { base, invitationAddress, localAddress } from "./hosts";
import {
  GrantReceipt,
  InvitationScope,
  memberScope,
  type Grant,
} from "./Invitation";
import { Storage } from "./Storage";
import { Diagnostics, Playtests } from "./ServerTools";
import { describeVersion, compatible } from "../sync/version";
import type { Workspace } from "./session";
import type { FailedItem } from "../sync/outbox";
import { Clipboard, KeyRound, Link2, RefreshCw, Users } from "lucide-react";
import {
  SyncClient,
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
  locked?: boolean;
  lockInvite?: (pending: boolean) => void;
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

const muted = { color: "var(--muted)", fontSize: 12, lineHeight: 1.55 };
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
type PresenceOptions = Pick<
  Config,
  "shareTyping" | "shareCursor" | "shareFilenames"
>;
export function SharingOptions({
  value,
  change,
}: {
  value: PresenceOptions;
  change: (options: PresenceOptions) => void;
}) {
  return (
    <section className="presenceChoices" aria-label="What teammates can see">
      <label className="row">
        <input
          style={{ width: 15 }}
          type="checkbox"
          checked={true === value.shareCursor}
          onChange={(e) => change({ ...value, shareCursor: e.target.checked })}
        />
        Share my cursor in team chats
      </label>
      <label className="row">
        <input
          style={{ width: 15 }}
          type="checkbox"
          checked={true === value.shareTyping}
          onChange={(e) => change({ ...value, shareTyping: e.target.checked })}
        />
        Show teammates my unsent text while typing
      </label>
      <label className="row">
        <input
          type="checkbox"
          style={{ width: 15 }}
          checked={true === value.shareFilenames}
          onChange={(e) =>
            change({ ...value, shareFilenames: e.target.checked })
          }
        />
        Share changed filenames with teammates
      </label>
      <small>
        Teammates can see your name and current branch. Private chats hide your
        cursor, draft and changed filenames. Draft previews pause for
        attachments and @ references.
      </small>
      <small>
        Filenames include up to 80 changed paths, including new files. Local or
        private changes can hide paths until the workspace is clean. Chats share
        the same project files.
      </small>
    </section>
  );
}

export function OwnerTools({
  client,
  projectName,
  notify,
  compact = false,
  lockInvite,
}: {
  compact?: boolean;
  projectName?: string;
  lockInvite?: (pending: boolean) => void;
  client: SyncClient;
  notify: Props["notify"];
}) {
  const [keys, setKeys] = useState<AccessKey[]>([]);
  const [label, setLabel] = useState("");
  const memberLabel = useRef<HTMLInputElement>(null);
  const held = useRef(false);
  const focusNext = useRef(false);
  function lock(pending: boolean) {
    held.current = pending;
    lockInvite?.(pending);
  }
  const [mode, setMode] = useState<Grant["kind"]>("Invitation");
  const [custom, setCustom] = useState("");
  const local = localAddress(client.config.url);
  const [testHere, test] = useState(false);
  const [domain, setDomain] = useState("");
  const check = useRef<AbortController>(undefined);
  const [issued, setIssued] = useState<Grant>();
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!busy && !issued && focusNext.current) {
      focusNext.current = false;
      memberLabel.current?.focus();
    }
  }, [busy, issued]);
  const refresh = async () => {
    if (!compact) setKeys(await client.keys());
  };
  useEffect(() => {
    void refresh().catch((e) => setError(errorText(e)));
  }, [client, compact]);
  useEffect(
    () => () => {
      check.current?.abort();
      if (held.current) lock(false);
    },
    [],
  );
  async function run(action: () => Promise<void>, creating = false) {
    if (busy || held.current) return;
    setError("");
    setBusy(true);
    if (creating) lock(true);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
      if (creating && held.current) lock(false);
      setBusy(false);
      return;
    }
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
        testHere,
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
  const requiresDomain = local && !testHere && mode === "Invitation";
  const domainField = (
    <label>
      Public server address
      <input
        type="url"
        aria-label="Public server address"
        disabled={busy}
        required={requiresDomain}
        value={domain}
        onChange={(e) => {
          setError("");
          setDomain(e.target.value);
        }}
        autoComplete="off"
        placeholder="https://sync.example.com"
      />
      <small>
        {local && "The local address works only here. "}Shed checks the HTTPS
        address from this computer without sending your key.
      </small>
    </label>
  );
  const server =
    issued?.kind === "Invitation" ? issued.address : client.config.url;
  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setError("");
      notify("Member ID copied");
    } catch {
      setError("Clipboard unavailable. Member ID: " + id);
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
        Invite to server
      </h3>
      <div className="inviteDestination">
        <bdi dir="ltr">{base(server)}</bdi>
        <p>{memberScope}</p>
        {projectName && mode === "Invitation" && server !== base(server) && (
          <small>
            Opens <strong>{projectName}</strong> first.
          </small>
        )}
      </div>
      {issued ? (
        <GrantReceipt
          grant={issued}
          server={server}
          notify={notify}
          done={() => {
            setDomain("");
            test(false);
            setIssued(undefined);
            lock(false);
            focusNext.current = true;
            setError("");
          }}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || !label.trim() || (requiresDomain && !domain.trim()))
              return;
            void run(issue, true);
          }}
        >
          <label>
            Member label
            <input
              ref={memberLabel}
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
                disabled={busy}
                onChange={(e) => {
                  setMode(e.target.value as Grant["kind"]);
                  test(false);
                  setDomain("");
                  setError("");
                }}
              >
                <option value="Invitation">
                  Single-use link, valid for 24 hours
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
                disabled={busy}
                onChange={(e) => setCustom(e.target.value)}
              />
            </label>
          )}
          {mode === "Invitation" &&
            (local ? (
              <>
                {testHere ? (
                  <small className="localWarning">
                    Only for testing here. This link won't work on another
                    device.
                  </small>
                ) : (
                  domainField
                )}
              </>
            ) : (
              <details
                onToggle={(e) => {
                  if (!e.currentTarget.open && !busy) {
                    setDomain("");
                    setError("");
                  }
                }}
              >
                <summary
                  aria-disabled={busy}
                  onClick={(event) => {
                    if (busy) event.preventDefault();
                  }}
                >
                  Use another HTTPS address
                </summary>
                {domainField}
              </details>
            ))}
          <div className="row wrap">
            <button
              className="primary"
              disabled={
                busy || !label.trim() || (requiresDomain && !domain.trim())
              }
            >
              {mode === "Invitation" ? <Link2 /> : <KeyRound />}
              {busy
                ? "Please wait..."
                : mode === "Invitation"
                  ? testHere
                    ? "Create test invitation"
                    : "Create invitation"
                  : "Create API key"}
            </button>
            {local && mode === "Invitation" && (
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={() => {
                  setDomain("");
                  setError("");
                  test(!testHere);
                }}
              >
                {testHere ? "Use an HTTPS address" : "Test on this computer"}
              </button>
            )}
          </div>
        </form>
      )}
      {!compact && !issued && (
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
                onClick={() => void copyId(k.id)}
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
  locked,
  lockInvite,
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
    setOptions({});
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
            <OwnerTools
              key={client.config.url + "/" + session.project.id}
              client={client}
              lockInvite={lockInvite}
              projectName={session.project.name}
              notify={notify}
            />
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
                <button className="outline" disabled={locked} onClick={leave}>
                  Confirm disconnect
                </button>
              </div>
            </div>
          ) : (
            <button
              className="outline"
              disabled={locked}
              onClick={() => setLeaving(true)}
            >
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
          {auth === "code" && <InvitationScope url={address} />}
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
