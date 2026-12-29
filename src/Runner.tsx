import { useEffect, useState } from "react";
import {
  Monitor,
  Server,
  RefreshCw,
  Play,
  Copy,
  PackageOpen,
  Check,
} from "lucide-react";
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
  const [specs, update] = useState<JobSpec[]>();
  const [loading, setLoading] = useState(true);
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [keys, setKeys] = useState<AccessKey[]>([]);
  const [clearMappings, setClearMappings] = useState(false);
  const [mappings, setMappings] = useState<string[]>([]);
  const [pair, setPair] = useState("");
  const [grant, setGrant] = useState<Record<string, string>>({});
  const [tick, refresh] = useState(0);
  const [busy, wait] = useState(false);
  const selected = ws.targets.get(root);
  const locked = busy || ws.jobs.has(root);
  useEffect(() => {
    setPair("");
    update(undefined);
    go("Devices");
    setKeys([]);
    setLoading(true);
    setError("");
    setClearMappings(false);
    setMappings([]);
    setGrant({});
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
          setPollError("");
        }
      } catch (e) {
        if (!abort.signal.aborted) setPollError(String(e));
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

  async function start(code?: string) {
    if (!launch) return;
    await run(async () => {
      const flags = specs
        ? specs.length
          ? ["--merge-actions", ...actionArgs(specs)]
          : ["--clear-actions"]
        : [];
      if (
        specs &&
        !(await confirmAction(
          specs.length
            ? "Save these commands on this computer? Matching names replace existing commands. Authorized users can run them against their own workspace files and receive configured outputs."
            : "Remove all saved commands from this computer?",
        ))
      )
        return;
      if (ws.client !== client) return;
      launch([...localArgs, ...flags, ...(code ? ["--pair", code] : [])]);
    });
  }
  const labels: Record<string, string> = {
    win32: "Windows",
    darwin: "macOS",
    linux: "Linux",
  };
  return (
    <section className="runnerPanel">
      <header className="row">
        <nav className="row grow">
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
                setError("");
              }}
            >
              {value}
            </button>
          ))}
        </nav>
        <button title="Refresh runners" onClick={() => refresh((n) => n + 1)}>
          <RefreshCw />
        </button>
      </header>
      {tab === "Recent builds" ? (
        <RecentBuilds key={connection.url} config={connection} refresh={tick} />
      ) : tab === "Devices" ? (
        <div className="runnerList">
          <p>
            Choose where your agent works on <strong>{chat.branch}</strong>. You
            can run a build or test once without moving your chat.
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
                <button className="outline" onClick={() => go("Set up")}>
                  Set up a runner
                </button>
              )}
            </div>
          )}
          {devices.map((device) => {
            const active = selected?.id === device.id;
            const ready =
              device.online &&
              device.approved &&
              device.compatible !== false &&
              !device.busy;
            const [os, arch] = device.platform.split(" / ");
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
                        labels[os] || os,
                        arch,
                        device.release && "v" + device.release,
                      ]
                        .filter(Boolean)
                        .join(" / ")}
                    </small>
                  </div>
                  <span className="runnerState" data-ready={ready}>
                    {device.compatible === false
                      ? "Update runner"
                      : !device.approved
                        ? "Needs approval"
                        : !device.online
                          ? "Offline"
                          : device.busy
                            ? "Busy"
                            : "Ready"}
                  </span>
                  {device.approved && (
                    <button
                      className={active ? "" : "outline"}
                      aria-pressed={active}
                      disabled={locked || !ready || active}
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
                {device.approved && device.actions.length > 0 && (
                  <div className="runnerActions">
                    {device.actions.map((action) => {
                      const build = device.builds?.includes(action);
                      return (
                        <button
                          key={action}
                          disabled={locked || !ready}
                          onClick={() =>
                            run(async () => {
                              if (
                                !(await confirmAction(
                                  "Run " +
                                    action +
                                    " on " +
                                    device.name +
                                    " with your current workspace files? " +
                                    (build
                                      ? "The build ZIP will be uploaded to your sync server. No playtest link is created automatically."
                                      : "Only changes and logs will return. Ignored build files will be removed."),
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
                {active && !ready && !locked && (
                  <small>Switch to this computer to keep working.</small>
                )}
                {owner && (
                  <details>
                    <summary>
                      {device.approved ? "Manage access" : "Approve device"}
                    </summary>
                    <small style={{ overflowWrap: "anywhere" }}>
                      Match this ID to the runner terminal before approving.{" "}
                      {device.id}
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
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await runnerCall(connection, "approve", {
                              id: device.id,
                              access: grant[device.id] ?? device.access,
                            });
                            setPair("");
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
                            for (const [path, d] of ws.targets)
                              if (d.id === device.id) ws.targets.delete(path);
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
                Selected runner unavailable. Choose a device or return to this
                computer.
              </p>
            )}
        </div>
      ) : (
        <div className="runnerList">
          {launch && (
            <HostActions entries={ws.p.entries} specs={specs} update={update} />
          )}
          {launch && owner && (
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
              runner from this same workspace each time. Pairing is saved for{" "}
              <code>{root}</code>.
            </p>
          )}
          {launch && (
            <button className="outline" disabled={busy} onClick={() => start()}>
              <Play /> Restart a paired runner here
            </button>
          )}
          {owner && (
            <>
              <p>
                Install shed-runner and shed-agent on a trusted device with a
                checkout of this project. The device connects outbound. Only
                approve machines you recognize. Anyone with an approved key can
                run agent work and configured actions with the runner user's
                permissions.
              </p>
              {!pair ? (
                <button
                  className="outline"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const result = await runnerCall(connection, "pair", {});
                      if (ws.client === client) setPair(result.code);
                    })
                  }
                >
                  Pair a device
                </button>
              ) : (
                <>
                  <small>
                    Single-use code, expires in 10 minutes. On the other machine
                    run
                  </small>
                  <code
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    shed-runner --server {connection.url} --repo PATH --pair{" "}
                    {pair}
                  </code>
                  <div className="row wrap">
                    <button
                      className="outline"
                      onClick={() =>
                        run(async () => {
                          await navigator.clipboard.writeText(pair);
                          ws.notify("Pairing code copied");
                        })
                      }
                    >
                      <Copy />
                      Copy code
                    </button>
                    {launch && (
                      <button className="primary" onClick={() => start(pair)}>
                        Pair this computer
                      </button>
                    )}
                    <button onClick={() => setPair("")}>Hide code</button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
      {(error || pollError) && <p role="alert">{error || pollError}</p>}
    </section>
  );
}
