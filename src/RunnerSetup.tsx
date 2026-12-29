import { useEffect, useId, useState } from "react";
import { Monitor, Server, Copy, Play } from "lucide-react";
import { runnerCall, type Device } from "../sync/runner-api";
import { runnerScopes, type RunnerScope } from "../sync/runner-scope";
import { deviceOS } from "./runner-client";
import type { Config } from "../sync/client";
import type { ReactNode } from "react";

const scopeLabels = {
  actions: "Builds and tests",
  agents: "Agent work",
  both: "Agents, builds and tests",
};
export function Scope({
  value,
  onChange,
  limit = "both",
  label = "Allow",
}: {
  value: RunnerScope;
  onChange: (scope: RunnerScope) => void;
  limit?: RunnerScope;
  label?: string;
}) {
  return (
    <label className="scopeField">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as RunnerScope)}
      >
        {runnerScopes
          .filter((s) => limit === "both" || limit === s)
          .map((s) => (
            <option key={s} value={s}>
              {scopeLabels[s]}
            </option>
          ))}
      </select>
    </label>
  );
}
export function deviceStatus(device: Device, stale: boolean) {
  if (stale)
    return {
      state: "Status unknown",
      reason: "Check Team sync and refresh before running a job.",
    };
  if (device.compatible === false)
    return {
      state: "Update runner",
      reason: "Update Shed on this machine, then restart its runner.",
    };
  if (!device.online)
    return {
      state: device.approved ? "Offline" : "Offline / Needs approval",
      reason:
        "Last seen " +
        new Date(device.seen).toLocaleString() +
        ". Restart the runner from the same checkout without a new code. Check its connection to the sync server.",
    };
  if (!device.approved)
    return {
      state: "Needs approval",
      reason: "Match the ID below with the runner terminal before approving.",
    };
  if (device.busy)
    return {
      state: "Busy",
      reason:
        "Wait for the current job on this device to finish or choose another computer.",
    };
  if (device.scope === "actions" && !device.actions.length)
    return {
      state: "No commands",
      reason: "Restart this runner with a build or test command.",
    };
  return { state: "Ready", reason: "" };
}

export function deviceLabel(device: Device) {
  if (!device.approved)
    return "Requests " + scopeLabels[device.limit ?? "both"].toLowerCase();
  const scope = device.scope;
  if (scope === "agents") return "Agent work only";
  const total = device.actions.length;
  if (!total)
    return scope === "actions"
      ? "Builds and tests only"
      : "Agent work allowed / No commands configured";
  const zips = device.actions.filter((a) => device.builds?.includes(a)).length;
  return [
    scope === "actions" ? "Builds and tests only" : "Agent work allowed",
    total + (total === 1 ? " command" : " commands"),
    zips ? zips + (zips === 1 ? " ZIP" : " ZIPs") : "No ZIP",
  ].join(" / ");
}
type Ticket = { code: string; expires: number; deviceId?: string };
export function RunnerSetup({
  active,
  remote,
  setRemote,
  connection,
  launch,
  owner,
  children,
  start,
  busy,
  devices,
  review,
  issue,
  hasActions,
  hasAccounts,
}: {
  active: boolean;
  remote: boolean;
  setRemote: (remote: boolean) => void;
  connection: Config;
  launch: boolean;
  owner: boolean;
  children: (scope: RunnerScope) => ReactNode;
  issue: string;
  hasActions: boolean;
  hasAccounts: boolean;
  start: (scope?: RunnerScope, name?: string) => Promise<void>;
  busy: boolean;
  devices: Device[];
  review: (id?: string) => void;
}) {
  const [paired, received] = useState(""),
    [name, rename] = useState(""),
    [localScope, setLocal] = useState<RunnerScope>("actions"),
    [remoteScope, setExternal] = useState<RunnerScope>("actions"),
    [ticket, setTicket] = useState<Ticket>(),
    [notice, say] = useState(""),
    [commandNotice, showCopy] = useState(""),
    [loading, wait] = useState(false),
    [now, tick] = useState(Date.now);
  const scope = remote ? remoteScope : localScope;
  const setScope = remote ? setExternal : setLocal;
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(
    new URL(connection.url).hostname,
  );
  const url = new URL(connection.url);
  const destination = loopback
    ? "https://YOUR-DOMAIN" + url.pathname
    : connection.url;
  const safe = /^https:\/\/[a-zA-Z0-9.\-:\[\]_/]+$/.test(destination);
  const command =
    'shed-runner --server "' +
    (safe ? destination : "YOUR-PROJECT-URL") +
    '" --repo . --allow ' +
    scope +
    (scope === "actions" ? ' --action "Check=git status --short"' : "") +
    " --pair-stdin";
  const seconds = Math.max(0, Math.ceil(((ticket?.expires ?? 0) - now) / 1000));
  const blocked = busy || loading;
  useEffect(() => showCopy(""), [command]);
  const arrived =
    ticket?.deviceId && devices.find((d) => d.id === ticket.deviceId);
  const match = arrived || devices.find((d) => d.id === paired);
  useEffect(() => {
    if (arrived) {
      received(arrived.id);
      setTicket(undefined);
    }
    if (match) say("");
  }, [arrived, match]);
  const reasonId = useId();
  const pairIssue =
    issue ||
    (scope === "actions" && !hasActions
      ? "Add a build or test command before pairing this computer."
      : scope === "agents" && hasActions
        ? "Remove drafted commands or choose Agents, builds and tests."
        : scope === "actions" && hasAccounts
          ? "Pairing for builds replaces saved account assignments. Unassign the pending accounts or choose Agents, builds and tests."
          : "");
  useEffect(() => {
    if (!ticket) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticket]);
  async function pair() {
    wait(true);
    say("");
    showCopy("");
    try {
      if (ticket && seconds) {
        const res = await runnerCall(connection, "cancel-pair", {
          code: ticket.code,
        });
        say(
          res.removed
            ? "Code cancelled."
            : "Code used or expired. Review pending devices.",
        );
        if (!res.removed && ticket.deviceId) received(ticket.deviceId);
        setTicket(undefined);
      } else {
        const next = await runnerCall(connection, "pair", { scope });
        tick(Date.now());
        const ttl = Number.isFinite(next.ttlMs)
          ? Math.min(next.ttlMs, 600000)
          : 600000;
        received("");
        setTicket({
          code: next.code,
          deviceId: next.deviceId,
          expires: Date.now() + ttl,
        });
      }
    } catch (e) {
      say(String(e));
    } finally {
      wait(false);
    }
  }
  async function copy(value: string, label: string) {
    const report = label === "Command" ? showCopy : say;
    try {
      await navigator.clipboard.writeText(value);
      report(label + " copied.");
    } catch {
      report("Clipboard unavailable. Allow clipboard access and try again.");
    }
  }
  if (!active) return null;
  const pending = devices.filter((d) => !d.approved);
  return (
    <section className="runnerList">
      {owner && launch && (
        <div className="runnerChoice row wrap">
          <button aria-pressed={!remote} onClick={() => setRemote(false)}>
            <Monitor />
            This computer
          </button>
          <button aria-pressed={remote} onClick={() => setRemote(true)}>
            <Server />
            Another device
          </button>
        </div>
      )}
      {owner && remote && match ? (
        <section className="runnerSettings runnerMatch" role="status">
          <strong>
            {match.name} / {deviceOS(match.platform)}
          </strong>
          <p>
            {match.approved
              ? "Approved. Open the device to see available commands."
              : "Code used. Compare the ID before approving. If the terminal shows an error or a different ID, revoke this device."}
          </p>
          <div className="row wrap">
            <button className="primary" onClick={() => review(match.id)}>
              {match.approved ? "View device" : "Review device"}
            </button>
            <button onClick={() => received("")}>Pair another device</button>
          </div>
        </section>
      ) : (
        <>
          {owner &&
            (remote && (loading || (ticket && seconds)) ? (
              <strong>{scopeLabels[scope]}</strong>
            ) : (
              <Scope
                value={scope}
                onChange={setScope}
                label="New device can run"
              />
            ))}
          {owner && (
            <p className="scopeNote">
              {scope === "actions"
                ? "Install Shed, Git and your build tools. No Codex or Claude login needed."
                : scope === "agents"
                  ? "Agent work only. Install Shed and Git and sign in to Codex or Claude Code on that device."
                  : "Commands run independently. For agent work, also sign in to Codex or Claude Code on that device."}
            </p>
          )}
          {!remote ? (
            <>
              {owner && (
                <p>
                  Let approved teammates use this checkout through Shed. Each
                  job runs with your computer account's permissions. Only
                  approve people and code you trust.
                </p>
              )}
              {owner && (
                <label>
                  Device name
                  <input
                    maxLength={64}
                    placeholder="Use this computer's name"
                    value={name}
                    onChange={(e) => rename(e.target.value)}
                  />
                </label>
              )}
              {children(scope)}
              {(owner ? pairIssue : issue) && (
                <small id={reasonId} role="status">
                  {owner ? pairIssue : issue}
                </small>
              )}
              <div className="row wrap">
                {owner && (
                  <button
                    className="primary"
                    disabled={blocked || !!pairIssue}
                    aria-describedby={pairIssue ? reasonId : undefined}
                    onClick={() => start(scope, name.trim())}
                  >
                    <Play />
                    Pair this computer
                  </button>
                )}
                <button
                  className="outline"
                  disabled={blocked || !!issue}
                  aria-describedby={issue ? reasonId : undefined}
                  onClick={() => start()}
                >
                  Restart a paired runner here
                </button>
              </div>
              <small>
                Keep the terminal open. To finish pairing, match its ID in
                Devices and approve it. A restart keeps the existing device
                limit.{" "}
                {owner &&
                  scope === "actions" &&
                  "To edit accounts for an existing agent runner, choose Agent work above."}
              </small>
            </>
          ) : (
            <>
              <section className="runnerSettings runnerGuide">
                <strong>1. Open the project folder in a terminal</strong>
                <p>Run this on the other computer. Leave the terminal open.</p>
                {loopback && (
                  <p role="alert">
                    This address works only here. Replace YOUR-DOMAIN with your
                    HTTPS proxy address. Keep the project path.
                  </p>
                )}
                {!safe && (
                  <p role="alert">
                    Replace YOUR-PROJECT-URL with your trusted HTTPS project
                    address.
                  </p>
                )}
                <code>{command}</code>
                <div className="row wrap">
                  <button
                    className="outline"
                    onClick={() => copy(command, "Command")}
                  >
                    <Copy />
                    {loopback || !safe ? "Copy template" : "Copy command"}
                  </button>
                  {commandNotice && (
                    <small role="status">{commandNotice}</small>
                  )}
                </div>
                {scope === "actions" && (
                  <small>
                    Check runs Git status only when you request it. It does not
                    create a build.
                  </small>
                )}
                {scope !== "agents" && (
                  <details>
                    <summary>Offer a build command</summary>
                    <p>
                      {scope === "actions"
                        ? "Replace the Check action with"
                        : "Before --pair-stdin, add"}{" "}
                      <code>--action "Build=YOUR-COMMAND"</code>. Use your own
                      trusted command. For a ZIP, also add{" "}
                      <code>--output "Build=dist"</code>. The command must
                      create a new ignored dist folder. Keep secrets out of the
                      command.
                    </p>
                  </details>
                )}
                <details>
                  <summary>Command not found?</summary>
                  <p>
                    Extract the full Shed archive for this device. Keep
                    shed-agent beside shed-runner. Replace the first word with
                    its full path, for example:
                  </p>
                  <small>Windows PowerShell</small>
                  <code>&amp; "C:\Tools\Shed\shed-runner.exe"</code>
                  <small>macOS or Linux</small>
                  <code>"$HOME/Shed/shed-runner"</code>
                </details>
              </section>
              <section className="runnerSettings runnerGuide">
                <strong>2. Paste a one-time code at the hidden prompt</strong>
                <p>
                  Send privately to this device only. Press Enter after pasting.
                  Never share your server key.
                </p>
                {ticket && seconds > 0 ? (
                  <>
                    <div className="row wrap">
                      <button
                        className="primary"
                        onClick={() => copy(ticket.code, "Pairing code")}
                      >
                        <Copy />
                        Copy code
                      </button>
                      <small>
                        {Math.floor(seconds / 60)}:
                        {String(seconds % 60).padStart(2, "0")} remaining
                      </small>
                      <button disabled={blocked} onClick={pair}>
                        Cancel code
                      </button>
                    </div>
                  </>
                ) : (
                  <button className="primary" disabled={blocked} onClick={pair}>
                    {ticket
                      ? "Code expired. Create another"
                      : "Create pairing code"}
                  </button>
                )}
                {ticket && seconds > 0 && (
                  <small role="status">
                    {ticket.deviceId
                      ? "Waiting for this device. Next, match the ID in the terminal."
                      : "On older servers, check pending devices and verify permissions manually."}
                  </small>
                )}
                {notice && <small role="status">{notice}</small>}
              </section>
              {(!ticket?.deviceId || !seconds) && (
                <section className="runnerSettings">
                  <strong>3. Match the terminal ID before approving</strong>
                  <button className="outline" onClick={() => review()}>
                    {pending.length
                      ? "Review pending devices (" + pending.length + ")"
                      : "View devices"}
                  </button>
                </section>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
