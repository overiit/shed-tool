import { actionCheck } from "./RunnerCheck";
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
import type { Chat, Message } from "./state";
import { RunnerResults, LatestRun, workspaceRuns } from "./RunnerResults";
import { runnerCall, type Device } from "../sync/runner-api";
import type { AccessKey } from "../sync/client";
import { confirmAction } from "./confirm";
import { Pop } from "./controls";
import { HostActions, actionArgs, type JobSpec } from "./RunnerBuilds";
import { RunnerAccounts } from "./Accounts";
import { deviceOS } from "./runner-client";
import { reviewAction } from "./RunnerReview";

type Props = {
  ws: Workspace;
  root: string;
  chat: Chat;
  open?: () => void;
  projectRoot?: string;
  launch?: (args: string[]) => void;
  refresh?: () => void;
  showChat?: () => void;
  openResult?: (message: Message) => void;
  initialCommand?: string;
};

export function RunnerTarget(props: Props) {
  const { ws, root, open } = props;
  const current = ws.targets.get(root);
  if (!ws.client && !current) return null;
  const label = current ? (
    <>
      <Server />
      Agent on {current.name}
    </>
  ) : (
    <>
      <Monitor />
      Agent on this computer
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
  openResult,
  refresh: refreshRepo,
  initialCommand = "",
}: Props) {
  const client = ws.client;
  const owner = ws.session?.owner;
  const [tab, go] = useState("Devices");
  const [remote, setRemote] = useState(!launch);
  const [focus, show] = useState("");
  const [capability, filter] = useState("all");
  const [command, choose] = useState(initialCommand);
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
  const agentReason = chat.privateChat
    ? "Private chats stay on this computer. Open a shared chat to use a runner."
    : ws.jobs.has(root)
      ? "Wait for the current job in this workspace to finish before starting another."
      : busy
        ? "Wait for the current request to finish."
        : "";
  const blockedReason =
    agentReason ||
    (chat.investigation
      ? "Investigations are read-only. Open a regular chat to run a build or test."
      : "");
  useEffect(() => {
    setScopes({});
    update(undefined);
    go("Devices");
    show("");
    setRemote(!launch);
    choose(initialCommand);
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
  const runs = workspaceRuns(ws, chat);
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
  const offers = (d: Device) =>
    d.approved && allowed(d.scope ?? "both", "action");
  const samePlatform = (d: Device) =>
    !platform || deviceOS(d.platform) === platform;
  const outputMatch = (d: Device, name: string) =>
    capability === "all" ||
    capability === (d.builds?.includes(name) ? "zip" : "check");
  const counts = new Map<string, number>();
  for (const d of devices.filter(offers)) {
    const ready = samePlatform(d) && !deviceStatus(d, !!pollError).reason;
    for (const name of d.actions) {
      counts.set(
        name,
        (counts.get(name) ?? 0) + (ready && outputMatch(d, name) ? 1 : 0),
      );
    }
  }
  if (command && !counts.has(command)) counts.set(command, 0);
  const commandVisible = (device: Device, name: string) =>
    (!command || command === name) && outputMatch(device, name);
  function review(id = "") {
    choose("");
    system("");
    filter("all");
    verify("");
    show(id);
    go("Devices");
  }
  const reviewing = devices.find((d) => d.id === focus);
  const visible = reviewing
    ? [reviewing]
    : devices.filter((device) => {
        if (!samePlatform(device)) return false;
        if (capability === "all" && !command) return true;
        if (!device.approved) return false;
        const scope = device.scope ?? "both";
        if (capability === "agent") return allowed(scope, "agent");
        return (
          offers(device) &&
          device.actions.some((action) => commandVisible(device, action))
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
        <RunnerResults
          key={JSON.stringify([
            connection.url,
            connection.projectId,
            ws.session?.keyId,
            root,
          ])}
          config={connection}
          refresh={tick}
          runs={runs}
          root={root}
          open={openResult}
        />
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
              {runs.length > 0 &&
                !command &&
                capability === "all" &&
                !platform && (
                  <LatestRun row={runs[0]} open={() => go("Recent builds")} />
                )}
              <p id={reasonId}>
                {blockedReason ||
                  (command ? (
                    <>
                      Choose a device for <strong>{command}</strong>. Shed
                      matches by name. Each device runs its own saved command.
                    </>
                  ) : (
                    <>
                      Choose where your agent works on{" "}
                      <strong>{chat.branch}</strong>. Click any build or test to
                      run it once without moving your chat.
                    </>
                  ))}
              </p>
              {!command && (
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
              )}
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
              {(devices.length > 0 ||
                platform ||
                capability !== "all" ||
                command) && (
                <div className="row wrap runnerFilters">
                  {!!counts.size && capability !== "agent" && (
                    <select
                      className="grow runnerCommand"
                      aria-label="Runner command"
                      value={command}
                      onChange={(e) => choose(e.target.value)}
                    >
                      <option value="">All commands</option>
                      {[...counts.keys()].sort().map((name) => (
                        <option key={name} value={name}>
                          {name} ({counts.get(name)} ready)
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    className="grow"
                    aria-label="Runner capability"
                    value={capability}
                    onChange={(e) => filter(e.target.value)}
                  >
                    <option value="all">All capabilities</option>
                    <option value="zip">Build a ZIP</option>
                    <option value="check">Commands without ZIP</option>
                    {!command && <option value="agent">Run an agent</option>}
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
                  {command &&
                  !devices.some((d) => offers(d) && d.actions.includes(command))
                    ? "No approved device offers this command. Ask the runner owner to add it or select another command."
                    : "No devices match these filters."}{" "}
                  <button
                    onClick={() => {
                      system("");
                      filter("all");
                      choose("");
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
                  {!command &&
                    (capability === "all" || capability === "agent") &&
                    device.approved &&
                    allowed(device.scope ?? "both", "agent") && (
                      <button
                        className={active ? "" : "outline"}
                        aria-pressed={active}
                        disabled={!!agentReason || !ready || active}
                        aria-describedby={
                          active
                            ? undefined
                            : agentReason
                              ? reasonId
                              : reason
                                ? messageId
                                : undefined
                        }
                        title={
                          active
                            ? "Selected for agent work"
                            : agentReason ||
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
                        if (!commandVisible(device, action)) return null;
                        const check = ready
                          ? actionCheck(device, action)
                          : undefined;
                        return (
                          <button
                            key={action}
                            disabled={locked || !ready || !!blockedReason}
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
                                const approved = await reviewAction(
                                  ws,
                                  root,
                                  device,
                                  action,
                                );
                                if (!approved) return;
                                if (ws.client !== client) return;
                                showChat?.();
                                try {
                                  await ws.send(
                                    root,
                                    chat,
                                    false,
                                    action,
                                    approved,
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
                            <small>
                              {!!check?.issues.length && (
                                <span className="runnerWarning">
                                  Check setup /{" "}
                                </span>
                              )}
                              {build ? "Build ZIP" : "Run once"}
                            </small>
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
