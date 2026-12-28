import { useEffect, useState } from "react";
import { Monitor, Server, RefreshCw, Play, Copy } from "lucide-react";
import type { Workspace } from "./session";
import type { Chat } from "./state";
import { runnerCall, type Device } from "../sync/runner-api";
import type { AccessKey } from "../sync/client";
import { confirmAction } from "./confirm";
import { Pop } from "./controls";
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
    setMappings([]);
    setGrant({});
    setDevices([]);
  }, [client]);
  useEffect(() => {
    if (!client) return;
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
  }, [client, owner, tick]);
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
  return (
    <section className="flexcol" style={{ gap: 12, minWidth: 0 }}>
      <header className="row">
        <strong className="grow">Run this workspace on</strong>
        <button
          title="Refresh runners"
          onClick={() => {
            setError("");
            refresh((n) => n + 1);
          }}
        >
          <RefreshCw />
        </button>
      </header>
      <button
        className="choice"
        aria-pressed={!selected}
        disabled={locked}
        onClick={() => select()}
      >
        <Monitor /> This computer {!selected && " / Selected"}
      </button>
      {devices.map((device) => (
        <section key={device.id} className="flexcol" style={{ gap: 6 }}>
          <div className="row wrap">
            <Server />
            <strong className="grow">{device.name}</strong>
            <small>
              {device.platform} /{" "}
              {device.release && (
                <span title={"Protocol " + device.protocol}>
                  v{device.release} /{" "}
                </span>
              )}
              {device.compatible === false
                ? "Update runner"
                : !device.approved
                  ? "Waiting for approval"
                  : device.online
                    ? "Online"
                    : "Offline"}
            </small>
          </div>
          <div className="row wrap">
            {device.approved && (
              <button
                className="outline"
                aria-pressed={device.id === selected?.id}
                disabled={locked || !device.online}
                onClick={() => select(device)}
              >
                {device.id === selected?.id ? "Selected" : "Use runner"}
              </button>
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
          </div>
          {device.id === selected?.id &&
            device.actions.map((action) => (
              <button
                key={action}
                disabled={locked || !device.online}
                className="outline"
                onClick={() =>
                  run(async () => {
                    if (
                      !(await confirmAction(
                        "Run " +
                          action +
                          " on " +
                          device.name +
                          " with the current workspace files? Ignored build outputs are discarded.",
                      ))
                    )
                      return;
                    showChat?.();
                    try {
                      await ws.send(root, chat, false, action, device);
                    } finally {
                      refreshRepo?.();
                    }
                  })
                }
              >
                <Play />
                {action}
              </button>
            ))}
        </section>
      ))}
      {selected && !devices.some((d) => d.id === selected.id) && (
        <p>
          Selected runner unavailable. Choose another device or return to this
          computer.
        </p>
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
          This project has a bare Git repository. Pair and restart the runner
          from this same workspace each time. Pairing is saved for{" "}
          <code>{root}</code>.
        </p>
      )}
      {launch && (
        <button
          className="outline"
          disabled={busy}
          onClick={() => launch(localArgs)}
        >
          <Play /> Restart a paired runner on this computer
        </button>
      )}
      {owner && (
        <>
          <p>
            Install shed-runner and shed-agent on a trusted device with a
            checkout of this project. The device connects outbound. Only approve
            machines you recognize. Anyone with an approved key can run agent
            work and configured actions with the runner user's permissions.
          </p>
          {!pair ? (
            <button
              className="outline"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const result = await runnerCall(connection, "pair", {});
                  setPair(result.code);
                })
              }
            >
              Pair a device
            </button>
          ) : (
            <>
              <small>
                Single-use code, expires in 10 minutes. On the other machine run
              </small>
              <code
                style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
              >
                shed-runner --server {connection.url} --repo PATH --pair {pair}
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
                  <button
                    className="primary"
                    onClick={() => launch([...localArgs, "--pair", pair])}
                  >
                    Pair this computer
                  </button>
                )}
                <button onClick={() => setPair("")}>Hide code</button>
              </div>
            </>
          )}
        </>
      )}
      {(error || pollError) && <p role="alert">{error || pollError}</p>}
    </section>
  );
}
