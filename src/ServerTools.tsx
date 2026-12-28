import { useEffect, useRef, useState } from "react";
import { Activity, Clipboard, PackageOpen } from "lucide-react";
import {
  endpoint,
  request,
  checkServer,
  HttpError,
  ProtocolError,
  type Config,
  type SyncClient,
  type Session,
} from "../sync/client";
import { describeVersion } from "../sync/version";
import { runnerCall, type Device } from "../sync/runner-api";

const mb = (bytes: number) =>
  (bytes / 1048576).toLocaleString(undefined, { maximumFractionDigits: 1 }) +
  " MB";
type Check = { label: string; value: string; issue?: boolean };

export function Diagnostics({
  config,
  pending,
  failed,
}: {
  config: Config;
  pending: number;
  failed: number;
}) {
  const [rows, set] = useState<Check[]>([]);
  const [busy, working] = useState(false);
  const [copied, copy] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function run() {
    const abort = (controller.current = new AbortController());
    const { signal } = abort;
    set([]);
    working(true);
    copy("");
    const add = (label: string, value: string, issue = false) =>
      set((old) => [...old, { label, value, issue }]);
    let step = "Network";
    try {
      const base = endpoint(config.url);
      const start = performance.now();
      const version = await checkServer(base, signal);
      add(
        step,
        (base.startsWith("https:") ? "HTTPS / TLS" : "Loopback HTTP") +
          " / " +
          Math.round(performance.now() - start) +
          " ms",
      );
      add("Compatibility", describeVersion(version));
      step = "Access";
      const session: Session = await (
        await request(base + "/v1/session", {}, config.key, signal)
      ).json();
      if (config.projectId && config.projectId !== session.project.id) {
        add(step, "Wrong project. Reconnect to the correct project.", true);
        return;
      }
      add(
        step,
        config.projectId ? "Key accepted / Project verified" : "Key accepted",
      );
      await Promise.all([
        (async () => {
          try {
            const res = await request(
              base + "/v1/diagnostics",
              { method: "POST" },
              config.key,
              signal,
            );
            const info = await res.json();
            add(
              "Storage",
              (info.active === "remote" ? "S3" : "Server disk") +
                " / " +
                info.count +
                " objects / " +
                mb(info.bytes) +
                " / Write and read passed",
            );
          } catch (e) {
            add(
              "Storage",
              e instanceof HttpError && e.code === 404
                ? "Update the sync server to test storage."
                : "Probe failed. Check migration status, disk space and bucket permissions.",
              true,
            );
          }
        })(),
        (async () => {
          try {
            const devices = await runnerCall<Device[]>(
              config,
              "",
              undefined,
              signal,
            );
            const ready = devices.filter((d) => d.approved && d.online).length;
            add(
              "Runners",
              devices.length
                ? ready + " of " + devices.length + " ready"
                : "None paired (optional)",
              !!devices.length && !ready,
            );
          } catch {
            add(
              "Runners",
              "Could not list devices. Check access and server version.",
              true,
            );
          }
        })(),
      ]);
    } catch (e) {
      const code =
        e instanceof ProtocolError && e.status
          ? e.status
          : e instanceof HttpError
            ? e.code
            : 0;
      add(
        step,
        step === "Network" && code === 401
          ? "The version endpoint requires authentication. Check the proxy or update the server."
          : code === 401
            ? "Key invalid or revoked. Reconnect with a valid key."
            : code === 426
              ? "Incompatible versions. Update Shed or the server."
              : code === 404 || code === 405
                ? "Check project and proxy path."
                : "Check DNS, certificate, proxy, CORS and server availability.",
        true,
      );
    } finally {
      working(false);
    }
  }
  const report = [
    ...rows,
    {
      label: "Local queue",
      value: pending + " pending / " + failed + " rejected",
      issue: !!failed,
    },
  ];
  return (
    <details className="serverTool">
      <summary>
        <Activity /> Server diagnostics
      </summary>
      <p>Checks the connection and writes a temporary 32-byte storage probe.</p>
      {report.map((r) => (
        <div key={r.label} className="checkLine">
          <span>{r.label}</span>
          <span style={{ color: r.issue ? "var(--accent)" : undefined }}>
            {r.value}
          </span>
        </div>
      ))}
      <div className="row wrap">
        <button type="button" className="outline" disabled={busy} onClick={run}>
          {busy ? "Checking..." : "Run diagnostics"}
        </button>
        {!!rows.length && !busy && (
          <button
            type="button"
            onClick={() =>
              navigator.clipboard
                .writeText(
                  report.map((r) => r.label + ": " + r.value).join("\n"),
                )
                .then(
                  () => copy("Copied"),
                  () => copy("Clipboard unavailable"),
                )
            }
          >
            <Clipboard />
            {copied || "Copy redacted report"}
          </button>
        )}
      </div>
    </details>
  );
}

export function Playtests({
  client,
  revision,
  notify,
  expanded = false,
}: {
  client: SyncClient;
  revision?: string;
  notify: (msg: string) => void;
  expanded?: boolean;
}) {
  const [links, set] = useState<Awaited<ReturnType<SyncClient["builds"]>>>([]);
  const [error, warn] = useState("");
  const [createdLink, link] = useState<{ id: string; url: string }>();
  const url = createdLink?.url;
  const [file, pick] = useState<File>();
  const [version, label] = useState(revision || "");
  const [days, expire] = useState(7);
  const [progress, track] = useState<number>();
  const controller = useRef<AbortController | null>(null);
  const [opened, toggle] = useState(expanded);
  const busy = progress !== undefined;
  const refresh = async () => {
    try {
      set(await client.builds());
    } catch (e) {
      warn(
        e instanceof HttpError && e.code === 404
          ? "Update the sync server to share builds."
          : String(e),
      );
    }
  };
  useEffect(() => {
    if (opened) void refresh();
  }, [opened, client]);
  useEffect(() => () => controller.current?.abort(), [client]);
  async function share() {
    if (!file || !version.trim()) return;
    const abort = (controller.current = new AbortController());
    track(0);
    warn("");
    link(undefined);
    try {
      const created = await client.publishBuild(
        file,
        version.trim(),
        days,
        abort.signal,
        track,
      );
      link(created);
      await refresh();
    } catch (e) {
      warn(abort.signal.aborted ? "Upload cancelled." : String(e));
    } finally {
      track(undefined);
    }
  }
  return (
    <details
      className="serverTool"
      open={opened}
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>
        <PackageOpen /> Share a playtest
      </summary>
      <p>
        Export your game or app, then ZIP the runnable build and its required
        files. Anyone with the link can download it without Shed. Exclude source
        files and secrets.
      </p>
      {client.config.url.startsWith("http:") && (
        <p role="alert">
          This address works on this computer only. Connect through a public
          HTTPS domain to share remotely.
        </p>
      )}
      <fieldset disabled={busy}>
        <label>
          Build archive (ZIP, up to 8 GiB)
          <input
            type="file"
            accept=".zip"
            onChange={(e) => {
              pick(e.target.files?.[0]);
              link(undefined);
            }}
          />
        </label>
        <label>
          Build label
          <input
            maxLength={160}
            value={version}
            onChange={(e) => label(e.target.value)}
            placeholder="Windows / branch and revision"
          />
        </label>
        <label>
          Link expires
          <select value={days} onChange={(e) => expire(Number(e.target.value))}>
            {[1, 3, 7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} day{n === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      {busy ? (
        <div className="row">
          <progress value={progress} max={100} />
          {progress}%
          <button
            disabled={progress === 100}
            onClick={() => controller.current?.abort()}
          >
            Cancel upload
          </button>
        </div>
      ) : (
        <button
          className="primary"
          disabled={!file || !version.trim()}
          onClick={share}
        >
          Upload and create link
        </button>
      )}
      {url && (
        <>
          <label>
            Playtest link (copy now)
            <input readOnly value={url} onFocus={(e) => e.target.select()} />
          </label>
          <button
            className="outline"
            onClick={() =>
              navigator.clipboard.writeText(url).then(
                () => notify("Playtest link copied"),
                () => warn("Select the link and copy it manually."),
              )
            }
          >
            <Clipboard />
            Copy playtest link
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {links.map((b) => (
        <div className="row" key={b.id}>
          <div className="grow">
            {b.name}
            <small>
              {b.revision} / {mb(b.bytes)} / {b.downloads} downloads / expires{" "}
              {new Date(b.expires).toLocaleDateString()}
            </small>
          </div>
          <button
            className="outline"
            onClick={async () => {
              try {
                await client.revokeBuild(b.id);
                if (createdLink?.id === b.id) link(undefined);
                await refresh();
              } catch (e) {
                warn(String(e));
              }
            }}
          >
            Revoke link
          </button>
        </div>
      ))}
    </details>
  );
}
