import { useEffect, useId, useState } from "react";
import {
  Monitor,
  Server,
  RefreshCw,
  Play,
  PackageOpen,
  Check,
} from "lucide-react";
import { Scope, deviceStatus, deviceLabel, RunnerSetup } from "./RunnerSetup";
import { allowed, type RunnerScope } from "../sync/runner-scope";
import type { Workspace } from "./session";
import type { Chat } from "./state";
import { runnerCall, type Device } from "../sync/runner-api";
import type { AccessKey } from "../sync/client";
import { confirmAction } from "./confirm";
import { Pop } from "./controls";
import {
  RecentBuilds,
  HostActions,
  actionArgs,
  type JobSpec,
} from "./RunnerBuilds";
import { RunnerAccounts } from "./Accounts";
import { actionConsent, deviceOS } from "./runner-client";

type Props = {
  ws: Workspace;
  root: string;
  chat: Chat;
  open?: () => void;
  projectRoot?: string;
  launch?: (args: string[]) => void;
  refresh?: () => void;
  showChat?: () => void;
};

export function RunnerTarget(props: Props) {
  const { ws, root, open } = props;
  const current = ws.targets.get(root);
  if (!ws.client && !current) return null;
  const label = current ? (
    <>
      <Server />
      {current.name}
    </>
  ) : (
    <>
      <Monitor />
      Local
    </>
  );
  if (open)
    return (
      <button title="Execution device" onClick={open}>
        {label}
      </button>
    );
  return (
    <Pop title="Execution device" label={label} wide>
      {(close) => <Runner {...props} showChat={close} />}
    </Pop>
  );
}

export function Runner({
  ws,
  root,
  chat,
  projectRoot,
  launch,
  showChat,
  refresh: refreshRepo,
}: Props) {
  const client = ws.client;
  const owner = ws.session?.owner;
  const [tab, go] = useState("Devices");
  const [remote, setRemote] = useState(!launch);
  const [focus, show] = useState("");
  const [capability, filter] = useState("all");
  const [platform, system] = useState("");
  const [specs, update] = useState<JobSpec[]>();
  const [loading, setLoading] = useState(true);
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [keys, setKeys] = useState<AccessKey[]>([]);
  const [clearMappings, setClearMappings] = useState(false);
  const [mappings, setMappings] = useState<string[]>([]);
  const [scopes, setScopes] = useState<Record<string, RunnerScope>>({});
  const [grant, setGrant] = useState<Record<string, string>>({});
  const [verified, verify] = useState("");
  const [tick, refresh] = useState(0);
  const [busy, wait] = useState(false);
  const selected = ws.targets.get(root);
  const locked = busy || ws.jobs.has(root);
  const reasonId = useId();
  const blockedReason = ws.jobs.has(root)
    ? "Wait for the current job in this workspace to finish before starting another."
    : busy
      ? "Wait for the current request to finish."
      : "";
  useEffect(() => {
    setScopes({});
    update(undefined);
    go("Devices");
    show("");
    setRemote(!launch);
    filter("all");
    system("");
    setKeys([]);
    setLoading(true);
    setError("");
    setClearMappings(false);
    setMappings([]);
    setGrant({});
    verify("");
    setDevices([]);
  }, [client]);
  useEffect(() => {
    if (!client || tab === "Recent builds") return;
    const abort = new AbortController();
    let timer = 0;
    async function load() {
      if (!client) return;
      try {
        const list = await runnerCall<Device[]>(
          client.config,
          "",
          undefined,
          abort.signal,
        );
        if (!abort.signal.aborted) {
          setDevices(list);
          verify((id) =>
            list.some(
              (d) =>
                d.id === id &&
                !d.approved &&
                d.online &&
                d.compatible !== false,
            )
              ? id
              : "",
          );
          setPollError("");
        }
      } catch (e) {
        if (!abort.signal.aborted) {
          verify("");
          setPollError(String(e));
        }
      }
      if (!abort.signal.aborted) setLoading(false);
      if (!abort.signal.aborted) timer = window.setTimeout(load, 3000);
    }
    void load();
    if (owner)
      client
        .keys()
        .then((k) => {
          if (!abort.signal.aborted) setKeys(k);
        })
        .catch((e) => setError(String(e)));
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [client, owner, tick, tab]);
  if (!client)
    return (
      <p>
        Connect to a sync server in Team sync to pair a runner. Local work stays
        available offline.
      </p>
    );
  const connection = client.config;
  let issue = "";
  let commandArgs: string[] = [];
  if (specs)
    try {
      commandArgs = actionArgs(specs);
    } catch (e) {
      issue = e instanceof Error ? e.message : String(e);
    }
  const localArgs = [
    "--server",
    connection.url,
    "--repo",
    projectRoot ?? root,
    ...(owner && clearMappings && !mappings.length
      ? ["--clear-accounts"]
      : owner
        ? mappings.flatMap((spec) => ["--account", spec])
        : []),
  ];
  const run = async (fn: () => Promise<void>) => {
    wait(true);
    setError("");
    try {
      await fn();
      refresh((n) => n + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      wait(false);
    }
  };
  async function select(device?: Device) {
    if (
      device &&
      !(await confirmAction(
        "Use " +
          device.name +
          " for this workspace? Agent prompts, project docs, attachments and all non-ignored changes travel through your sync server. Returned changes apply locally after a checkpoint. Only use machines you trust.",
      ))
    )
      return;
    if (ws.client !== client) return;
    if (device) ws.targets.set(root, device);
    else ws.targets.delete(root);
    ws.render();
    showChat?.();
  }

  async function start(scope?: RunnerScope, name?: string) {
    if (!launch) return;
    await run(async () => {
      if (issue) throw Error(issue);
      if (scope === "actions" && !specs?.length)
        throw Error(
          "Add a build or test command to pair an actions-only runner.",
        );
      if (
        !scope &&
        specs?.length === 0 &&
        devices.length &&
        devices.every((d) => d.limit === "actions")
      )
        throw Error(
          "A builds and tests runner needs a command. Keep saved actions or add a new command before restarting.",
        );
      const flags = specs
        ? specs.length
          ? ["--merge-actions", ...commandArgs]
          : ["--clear-actions"]
        : [];
      if (
        !scope &&
        specs &&
        !(await confirmAction(
          specs.length
            ? "Save these commands on this computer? A new pairing replaces all saved commands. Restarting only replaces matching commands. Approved users can run them on their own files and receive configured outputs."
            : "Remove all saved commands from this computer?",
        ))
      )
        return;
      if (ws.client !== client) return;
      if (
        scope &&
        !(await confirmAction(
          "Pair this computer? Stop and revoke any old pairing first. This replaces saved commands and login mappings here. Approved users can run the enabled work with this computer's permissions and receive outputs. Match the ID in Devices before approving.",
        ))
      )
        return;
      const code = scope
        ? (await runnerCall(connection, "pair", { scope })).code
        : undefined;
      if (ws.client !== client) return;
      launch([
        ...localArgs,
        ...flags,
        ...(name ? ["--name", name] : []),
        ...(code && scope ? ["--allow", scope, "--pair", code] : []),
      ]);
    });
  }
  const platforms = [
    ...new Set(devices.map((d) => deviceOS(d.platform))),
  ].sort();
  function review(id = "") {
    system("");
    filter("all");
    verify("");
    show(id);
    go("Devices");
  }
  const reviewing = devices.find((d) => d.id === focus);
  const commandVisible = (zip: boolean) =>
    capability === "all" || capability === (zip ? "zip" : "check");
  const visible = reviewing
    ? [reviewing]
    : devices.filter((device) => {
        if (platform && deviceOS(device.platform) !== platform) return false;
        if (capability === "all") return true;
        if (!device.approved) return false;
        const scope = device.scope ?? "both";
        if (capability === "agent") return allowed(scope, "agent");
        return (
          allowed(scope, "action") &&
          device.actions.some((action) =>
            commandVisible(!!device.builds?.includes(action)),
          )
        );
      });
  return (
    <section className="runnerPanel">
      <header className="row">
        <div
          className="row grow runnerTabs"
          role="group"
          aria-label="Runner pages"
        >
          {[
            "Devices",
            "Recent builds",
            ...(owner || launch ? ["Set up"] : []),
          ].map((value) => (
            <button
              key={value}
              aria-pressed={tab === value}
              onClick={() => {
                go(value);
                show("");
                verify("");
                setError("");
              }}
            >
              {value}
            </button>
          ))}
        </div>
        <button title="Refresh runners" onClick={() => refresh((n) => n + 1)}>
          <RefreshCw />
        </button>
      </header>
      {tab === "Recent builds" ? (
        <RecentBuilds key={connection.url} config={connection} refresh={tick} />
      ) : tab === "Devices" ? (
        <div className="runnerList">
          {reviewing ? (
            <div className="row wrap">
              <button className="outline" onClick={() => review()}>
                All devices
              </button>
              <strong>
                {reviewing.approved ? "Device approved" : "Review this device"}
              </strong>
              {reviewing.approved && blockedReason && (
                <p id={reasonId}>{blockedReason}</p>
              )}
            </div>
          ) : (
            <>
              <p id={reasonId}>
                {blockedReason || (
                  <>
                    Choose where your agent works on{" "}
                    <strong>{chat.branch}</strong>. Click any build or test to
                    run it once without moving your chat.
                  </>
                )}
              </p>
              <div className="row runnerCard" data-current={!selected}>
                <Monitor />
                <strong className="grow">This computer</strong>
                <button
                  className={selected ? "outline" : ""}
                  disabled={!selected || locked}
                  aria-pressed={!selected}
                  onClick={() => select()}
                >
                  {selected ? (
                    "Use locally"
                  ) : (
                    <>
                      <Check />
                      Selected
                    </>
                  )}
                </button>
              </div>
              {loading && <small>Checking devices...</small>}
              {!loading && !devices.length && !pollError && (
                <div className="runnerSettings">
                  <strong>No paired runners</strong>
                  <p>
                    {owner
                      ? "Connect a trusted computer to build and test your work."
                      : "Ask your server owner to grant access to a runner."}
                  </p>
                  {owner && (
                    <div className="row wrap">
                      <button
                        className="primary"
                        onClick={() => {
                          setRemote(true);
                          go("Set up");
                        }}
                      >
                        Set up another device
                      </button>
                      {launch && (
                        <button
                          className="outline"
                          onClick={() => {
                            setRemote(false);
                            go("Set up");
                          }}
                        >
                          Set up this computer
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {(devices.length > 0 || platform || capability !== "all") && (
                <div className="row wrap runnerFilters">
                  <select
                    className="grow"
                    aria-label="Runner capability"
                    value={capability}
                    onChange={(e) => filter(e.target.value)}
                  >
                    <option value="all">All capabilities</option>
                    <option value="zip">Build a ZIP</option>
                    <option value="check">Commands without ZIP</option>
                    <option value="agent">Run an agent</option>
                  </select>
                  <select
                    className="grow"
                    aria-label="Runner platform"
                    value={platform}
                    onChange={(e) => system(e.target.value)}
                  >
                    <option value="">All platforms</option>
                    {platforms.map((os) => (
                      <option key={os}>{os}</option>
                    ))}
                  </select>
                </div>
              )}
              {!loading && devices.length > 0 && !visible.length && (
                <p>
                  No devices match these filters.{" "}
                  <button
                    onClick={() => {
                      system("");
                      filter("all");
                    }}
                  >
                    Show all
                  </button>
                </p>
              )}
            </>
          )}
          {visible.map((device, index) => {
            const active = selected?.id === device.id;
            const scope = scopes[device.id] ?? device.scope ?? "both";
            const { state, reason } = deviceStatus(device, !!pollError);
            const ready = !reason;
            const messageId = reasonId + "-" + index;
            const description = blockedReason
              ? reasonId
              : reason
                ? messageId
                : undefined;
            return (
              <section
                key={device.id}
                className="runnerCard"
                data-current={active}
              >
                <div className="row wrap">
                  <Server />
                  <div className="grow">
                    <strong>{device.name}</strong>
                    <small title={"Protocol " + device.protocol}>
                      {[
                        deviceOS(device.platform),
                        device.release && "v" + device.release,
                      ]
                        .filter(Boolean)
                        .join(" / ")}
                    </small>
                  </div>
                  <span className="runnerState" data-ready={ready}>
                    {state}
                  </span>
                  {(capability === "all" || capability === "agent") &&
                    device.approved &&
                    allowed(device.scope ?? "both", "agent") && (
                      <button
                        className={active ? "" : "outline"}
                        aria-pressed={active}
                        disabled={locked || !ready || active}
                        aria-describedby={
                          active
                            ? undefined
                            : blockedReason
                              ? reasonId
                              : reason
                                ? messageId
                                : undefined
                        }
                        title={
                          active
                            ? "Selected for agent work"
                            : blockedReason ||
                              reason ||
                              "Use this device for future agent messages"
                        }
                        onClick={() => select(device)}
                      >
                        {active ? (
                          <>
                            <Check />
                            Selected
                          </>
                        ) : (
                          "Use runner"
                        )}
                      </button>
                    )}
                </div>
                <div className="runnerAbilities">
                  <small>{deviceLabel(device)}</small>
                  {reason && <small id={messageId}>{reason}</small>}
                </div>
                {capability !== "agent" &&
                  device.approved &&
                  allowed(device.scope ?? "both", "action") &&
                  device.actions.length > 0 && (
                    <div className="runnerActions">
                      {device.actions.map((action) => {
                        const build = device.builds?.includes(action);
                        if (!commandVisible(!!build)) return null;
                        return (
                          <button
                            key={action}
                            disabled={locked || !ready}
                            aria-describedby={description}
                            title={
                              blockedReason ||
                              reason ||
                              (build
                                ? "Run once and return a private ZIP"
                                : "Run once and return logs and changes")
                            }
                            onClick={() =>
                              run(async () => {
                                if (
                                  !(await confirmAction(
                                    actionConsent(device, action),
                                  ))
                                )
                                  return;
                                if (ws.client !== client) return;
                                showChat?.();
                                try {
                                  await ws.send(
                                    root,
                                    chat,
                                    false,
                                    action,
                                    device,
                                  );
                                } catch (e) {
                                  ws.notify(String(e));
                                } finally {
                                  refreshRepo?.();
                                }
                              })
                            }
                          >
                            {build ? <PackageOpen /> : <Play />}
                            <span className="grow">{action}</span>
                            <small>{build ? "Build ZIP" : "Run once"}</small>
                          </button>
                        );
                      })}
                    </div>
                  )}
                {active &&
                  (!ready || device.scope === "actions") &&
                  !locked && (
                    <small>Switch to this computer to keep working.</small>
                  )}
                {owner && (
                  <details
                    key={String(device.approved)}
                    open={reviewing && !device.approved ? true : undefined}
                  >
                    <summary>
                      {device.approved ? "Manage access" : "Approve device"}
                    </summary>
                    <small className="runnerIdentity">
                      Device ID <code>{device.id}</code>
                    </small>
                    {!device.approved && device.limit !== "agents" && (
                      <small>
                        {device.actions.length
                          ? "Commands offered: " + device.actions.join(", ")
                          : "No commands offered."}
                      </small>
                    )}
                    {!device.approved && (
                      <label className="row">
                        <input
                          type="checkbox"
                          disabled={
                            !!pollError ||
                            !device.online ||
                            device.compatible === false
                          }
                          checked={verified === device.id}
                          onChange={(e) =>
                            verify(e.target.checked ? device.id : "")
                          }
                        />
                        The ID matches the runner terminal
                      </label>
                    )}
                    {device.scope && device.limit === "both" && (
                      <Scope
                        value={scope}
                        limit={device.limit}
                        label={"Allow on " + device.name}
                        onChange={(v) =>
                          setScopes({ ...scopes, [device.id]: v })
                        }
                      />
                    )}
                    <small>
                      Only give trusted people access. Work runs with this
                      computer's permissions.
                    </small>
                    <div className="row wrap">
                      <select
                        aria-label={"Access for " + device.name}
                        value={grant[device.id] ?? device.access}
                        onChange={(e) =>
                          setGrant({ ...grant, [device.id]: e.target.value })
                        }
                      >
                        <option value="">Owner only</option>
                        {keys.map((k) => (
                          <option key={k.id} value={k.id}>
                            Owner and {k.label}
                          </option>
                        ))}
                      </select>
                      <button
                        className="primary"
                        disabled={
                          busy ||
                          (!device.approved &&
                            (verified !== device.id ||
                              !device.online ||
                              device.compatible === false ||
                              !!pollError))
                        }
                        onClick={() =>
                          run(async () => {
                            if (
                              device.busy &&
                              !(await confirmAction(
                                "Changing access may cancel active work. Continue?",
                              ))
                            )
                              return;
                            if (client !== ws.client) return;
                            await runnerCall(connection, "approve", {
                              scope: device.scope ? scope : undefined,
                              id: device.id,
                              access: grant[device.id] ?? device.access,
                            });
                            verify("");
                            setScopes({});
                          })
                        }
                      >
                        {device.approved ? "Save access" : "Approve"}
                      </button>
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            if (
                              !(await confirmAction(
                                "Disconnect " +
                                  device.name +
                                  " and cancel any running job?",
                              ))
                            )
                              return;
                            await runnerCall(connection, "revoke", {
                              id: device.id,
                            });
                            ws.notify(
                              "Runner removed. Select This computer or another device to continue.",
                            );
                            ws.render();
                          })
                        }
                      >
                        Revoke
                      </button>
                    </div>
                  </details>
                )}
              </section>
            );
          })}
          {selected &&
            !loading &&
            !devices.some((d) => d.id === selected.id) && (
              <p>
                {selected.name} was removed or your access changed. Choose Use
                locally, select another device or ask the owner to restore
                access.
              </p>
            )}
        </div>
      ) : null}
      {(owner || launch) && (
        <RunnerSetup
          active={tab === "Set up"}
          remote={remote}
          setRemote={setRemote}
          key={JSON.stringify([
            connection.url,
            connection.projectId,
            ws.session?.keyId,
          ])}
          connection={connection}
          owner={!!owner}
          launch={!!launch}
          start={start}
          busy={busy}
          issue={issue}
          hasActions={!!specs?.length}
          hasAccounts={!!mappings.length}
          devices={devices}
          review={review}
        >
          {(scope) => (
            <>
              {launch && (scope !== "agents" || specs) && (
                <HostActions
                  entries={ws.p.entries}
                  specs={specs}
                  update={update}
                />
              )}
              {launch &&
                owner &&
                (scope !== "actions" ||
                  mappings.length > 0 ||
                  clearMappings) && (
                  <RunnerAccounts
                    root={root}
                    members={keys}
                    mappings={mappings}
                    change={(next) => {
                      setMappings(next);
                      setClearMappings(!next.length);
                    }}
                    clear={clearMappings}
                    onClear={setClearMappings}
                  />
                )}
              {launch && !projectRoot && (
                <p>
                  This project has a bare Git repository. Pair and restart the
                  runner from this same workspace each time. Pairing is saved
                  for <code>{root}</code>.
                </p>
              )}
            </>
          )}
        </RunnerSetup>
      )}
      {(error || pollError) && (
        <p role="alert">
          {error ||
            "Could not reach the runner list. Check Team sync and refresh. " +
              pollError}
        </p>
      )}
    </section>
  );
}
