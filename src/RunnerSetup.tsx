import { useEffect, useState } from "react";
import { Monitor, Server, Copy, Play } from "lucide-react";
import { runnerCall, type Device } from "../sync/runner-api";
import { runnerScopes, type RunnerScope } from "../sync/runner-scope";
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
export function DeviceHelp({ device }: { device: Device }) {
  if (device.compatible === false)
    return <small>Update Shed on this machine, then restart its runner.</small>;
  if (!device.online)
    return (
      <small>
        Last seen {new Date(device.seen).toLocaleString()}. Restart the runner
        from the same checkout without a new code. Check its connection to the
        sync server.
      </small>
    );
  if (!device.approved)
    return (
      <small>
        {scopeLabels[device.limit ?? "both"]}. Match the ID below with the
        runner terminal.
      </small>
    );
  if (device.busy)
    return (
      <small>
        This device is running another job. Wait for Ready or choose a different
        computer.
      </small>
    );
  if (device.scope === "actions" && !device.actions.length)
    return (
      <small>
        No commands configured. Restart with an action to build or test.
      </small>
    );
  return <small>{scopeLabels[device.scope ?? "both"]}</small>;
}
type Ticket = { code: string; expires: number };
export function RunnerSetup({
  active,
  connection,
  launch,
  owner,
  children,
  start,
  busy,
  devices,
  review,
}: {
  active: boolean;
  connection: Config;
  launch: boolean;
  owner: boolean;
  children: ReactNode;
  start: (scope?: RunnerScope, name?: string) => Promise<void>;
  busy: boolean;
  devices: Device[];
  review: () => void;
}) {
  const [remote, setRemote] = useState(!launch),
    [name, rename] = useState(""),
    [scope, setScope] = useState<RunnerScope>("actions"),
    [ticket, setTicket] = useState<Ticket>(),
    [notice, say] = useState(""),
    [loading, wait] = useState(false),
    [now, tick] = useState(Date.now);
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
  useEffect(() => {
    if (!ticket) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticket]);
  async function pair() {
    wait(true);
    say("");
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
        setTicket(undefined);
      } else {
        const next = await runnerCall(connection, "pair", {});
        tick(Date.now());
        const ttl = Number.isFinite(next.ttlMs)
          ? Math.min(next.ttlMs, 600000)
          : 600000;
        setTicket({ code: next.code, expires: Date.now() + ttl });
      }
    } catch (e) {
      say(String(e));
    } finally {
      wait(false);
    }
  }
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      say(label + " copied.");
    } catch {
      say("Clipboard unavailable. Allow clipboard access and try again.");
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
      {owner && (
        <Scope value={scope} onChange={setScope} label="New device can run" />
      )}
      {!remote ? (
        <>
          {owner && (
            <p>
              Let approved teammates use this checkout through Shed. Each job
              runs with your computer account's permissions. Only approve people
              and code you trust.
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
          <div className="row wrap">
            {owner && (
              <button
                className="primary"
                disabled={blocked}
                onClick={() => start(scope, name.trim())}
              >
                <Play />
                Pair this computer
              </button>
            )}
            <button
              className="outline"
              disabled={blocked}
              onClick={() => start()}
            >
              Restart a paired runner here
            </button>
          </div>
          <small>
            Keep the terminal open. To finish pairing, match its ID in Devices
            and approve it. A restart keeps the existing device limit.
          </small>
          {children}
        </>
      ) : (
        <>
          <section className="runnerSettings">
            <strong>1. Open a terminal in the project folder</strong>
            <p>
              Install Shed on the other computer and check out the same Git
              project. Run this command there. Keep the terminal open.
            </p>
            {loopback && (
              <p role="alert">
                This server address only works here. Replace YOUR-DOMAIN with
                your HTTPS proxy address. Keep the project path.
              </p>
            )}
            {!safe && (
              <p>
                Replace YOUR-PROJECT-URL with your trusted HTTPS project
                address.
              </p>
            )}
            {scope === "actions" && (
              <small>
                Replace the sample Check command with your build or test
                command.
              </small>
            )}
            <code>{command}</code>
            <button
              className="outline"
              onClick={() => copy(command, "Command")}
            >
              <Copy />
              Copy command
            </button>
          </section>
          <section className="runnerSettings">
            <strong>2. Paste a one-time code when prompted</strong>
            <p>
              Share the code privately with this device only. It expires in 10
              minutes. The terminal hides what you paste.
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
            {notice && <small role="status">{notice}</small>}
          </section>
          <section className="runnerSettings">
            <strong>3. Match the device ID before approving</strong>
            <small>
              Work runs with the other computer's permissions. Only approve a
              trusted machine.
            </small>
            <button className="outline" onClick={review}>
              {pending.length
                ? "Review pending devices (" + pending.length + ")"
                : "View devices"}
            </button>
          </section>
        </>
      )}
    </section>
  );
}
