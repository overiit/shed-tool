import { useEffect, useState } from "react";
import { LockKeyhole, Play, Square, FolderOpen } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { privateHostAuth, type Config } from "../sync/client";
import { call } from "./native";
import { confirmAction } from "./confirm";

type LocalServer = Pick<Config, "url" | "key">;
const portSetting = "shed.private.port";
const autoSetting = "shed.private.auto";
export const hostStarted = "shed-private-start";
const portValue = () => localStorage.getItem(portSetting) || "4320";
privateHostAuth((key, origin) =>
  call<string>("host", "", "authorize", { key, origin }),
);
async function start(port: string) {
  if (!/^\d{4,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535)
    throw Error("Choose a port from 1024 to 65535.");
  const server = await call<LocalServer>("host", "", "start", {
    port: Number(port),
  });
  localStorage.setItem(portSetting, new URL(server.url).port);
  window.dispatchEvent(new CustomEvent(hostStarted, { detail: server.key }));
  return server;
}
export async function restoreLocalHost() {
  if (isTauri() && localStorage.getItem(autoSetting) === "yes")
    await start(portValue());
}
export function LocalHost({
  compact = false,
  disabled = false,
  connect,
}: {
  compact?: boolean;
  disabled?: boolean;
  connect: (server: LocalServer & { nickname: string }) => Promise<void> | void;
}) {
  const [host, setHost] = useState<LocalServer | null>(),
    [port, change] = useState(portValue),
    [auto, toggle] = useState(
      () => localStorage.getItem(autoSetting) === "yes",
    ),
    [busy, wait] = useState(""),
    [error, warn] = useState("");
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const value = await call<LocalServer | null>("host", "", "status");
        if (active) {
          setHost(value);
          warn((message) =>
            message.startsWith("Private server busy.") ? "" : message,
          );
          if (value) change(new URL(value.url).port);
        }
      } catch (e) {
        if (active) warn(String(e));
      }
    }
    if (!isTauri() || busy) return;
    void read();
    const timer = setInterval(read, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [busy]);
  if (!isTauri()) return null;
  async function run(label: string, fn: () => Promise<void>) {
    wait(label);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(String(e));
    } finally {
      wait("");
    }
  }
  const blocked = !!busy || disabled || host === undefined;
  async function stop() {
    if (
      !(await confirmAction(
        "Stop this private server? Connected projects will pause sync until you start it again. Your saved projects and files will stay on this computer.",
      ))
    )
      return;
    await call("host", "", "stop");
    setHost(null);
  }
  const open = (server: LocalServer) =>
    connect({ ...server, nickname: "Server host" });
  const button = host ? (
    <button
      type="button"
      className="primary"
      disabled={blocked}
      onClick={() => run("Opening projects...", async () => open(host))}
    >
      <FolderOpen />
      {compact ? "Use this server" : "Open server projects"}
    </button>
  ) : (
    <button
      type="button"
      className="primary"
      disabled={blocked}
      onClick={() =>
        run("Starting...", async () => {
          const server = await start(port);
          setHost(server);
          if (compact) await open(server);
        })
      }
    >
      <Play />
      Start private server
    </button>
  );
  return (
    <section className="privateHost">
      <div className="row wrap">
        <LockKeyhole />
        <div className="grow">
          <strong>Only this computer</strong>
          <small>
            {busy ||
              (host
                ? "Running at " + host.url
                : host === null
                  ? "Stopped"
                  : "Checking server...")}
          </small>
        </div>
        {button}
        {host && (
          <button
            type="button"
            disabled={blocked}
            onClick={() => run("Stopping...", stop)}
          >
            <Square />
            Stop
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!compact && (
        <>
          <p>
            Sync stays on this computer while Shed is open. Shed signs you in
            automatically. You choose which projects to connect.
          </p>
          <label className="prefLine">
            <div>
              <strong>Start when Shed opens</strong>
              <small>
                Reconnect linked projects automatically on this device.
              </small>
            </div>
            <input
              type="checkbox"
              checked={auto}
              disabled={blocked}
              onChange={(e) => {
                toggle(e.target.checked);
                if (e.target.checked) localStorage.setItem(autoSetting, "yes");
                else localStorage.removeItem(autoSetting);
              }}
            />
          </label>
          <details>
            <summary>Port and storage</summary>
            <label>
              Private port
              <input
                type="number"
                disabled={!!host || blocked}
                value={port}
                min="1024"
                max="65535"
                onChange={(e) => change(e.target.value)}
              />
            </label>
            <p>
              Each port has separate data in{" "}
              <code>~/.shed/servers/private/{port}</code>. Stop the server to
              change ports. The last successful port is used on startup.
            </p>
          </details>
          <details>
            <summary>How do I invite someone?</summary>
            <p>
              This address only works here. To share from this machine, set up
              an HTTPS reverse proxy to {host?.url || "the private server"} and
              give teammates the HTTPS address with an invitation code. Keep
              Shed open. For an always-on server, use the self-hosted service on
              a separate machine.
            </p>
          </details>
        </>
      )}
      {compact && !host && (
        <small>Configure startup and storage in Settings &gt; Host sync.</small>
      )}
    </section>
  );
}
