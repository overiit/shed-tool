import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { SyncClient } from "../sync/client";
import type { Capacity, StorageUsage, Volume } from "../sync/storage-api";

export function formatBytes(value: number | null) {
  if (value === null || !Number.isFinite(value) || value < 0) return "Unknown";
  const scale = Math.min(5, Math.floor(Math.log2(Math.max(1, value)) / 10));
  return (
    (value / 1024 ** scale).toLocaleString(undefined, {
      maximumFractionDigits: 1,
    }) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB", "PiB"][scale]
  );
}

function Disk({ name, volume }: { name: string; volume: Volume | null }) {
  if (!volume) return <p>{name} capacity unavailable</p>;
  const { free, total } = volume;
  const low = free < 1024 ** 3 || free < total * 0.05;
  return (
    <div className="limit">
      <div className="row wrap">
        <strong className="grow">{name}</strong>
        <span>
          {formatBytes(free)} free of {formatBytes(total)}
        </span>
      </div>
      <progress aria-label={name + " used"} value={total - free} max={total} />
      {low && (
        <small role="alert" style={{ color: "var(--accent)" }}>
          Low disk space. Add capacity or free space on the host before
          uploading large builds.
        </small>
      )}
    </div>
  );
}

function Amount({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="row">
      <span className="grow">{label}</span>
      <span style={{ fontVariantNumeric: "tabular-nums" }}>
        {formatBytes(value)}
      </span>
    </div>
  );
}

type Props = {
  client: SyncClient;
  local: boolean;
  refresh: number;
  reload: () => void;
};
function Breakdown({ client, local, refresh, reload }: Props) {
  const [report, setReport] = useState<StorageUsage>();
  const [failed, setFailed] = useState(false);
  const [busy, checking] = useState(true);
  useEffect(() => {
    let active = true;
    setFailed(false);
    checking(true);
    client
      .storageUsage()
      .then((result) => {
        if (active) setReport(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) checking(false);
      });
    return () => {
      active = false;
    };
  }, [client, refresh]);
  const files = report?.indexed;
  return (
    <div aria-busy={busy} style={{ display: "grid", gap: 7, marginBlock: 12 }}>
      {report && (
        <>
          <strong>On the server</strong>
          <Amount label="Databases and logs" value={report.databases} />
          <Amount
            label={local ? "Stored files" : "Local copies"}
            value={report.objects}
          />
          <small>
            File sizes include retained copies. Disk usage also includes other
            apps.
          </small>
          <strong style={{ marginTop: 6 }}>
            Indexed files across all projects
          </strong>
          {files ? (
            <>
              <Amount
                label="Chat, task and project attachments"
                value={files.attachments}
              />
              <Amount label="Runner and playtest builds" value={files.builds} />
              {files.shared > 0 && (
                <Amount label="Shared by both" value={files.shared} />
              )}
              {files.other > 0 && (
                <Amount label="Other files" value={files.other} />
              )}
            </>
          ) : (
            <small>Category totals unavailable.</small>
          )}
          <small>
            Identical files count once. Build sizes include unfinished uploads.
          </small>
          {(report.objects === null || report.databases === null || !files) && (
            <small>
              Some sizes could not be measured. Check the host directly.
            </small>
          )}
        </>
      )}
      {failed && (
        <p role="alert">
          Could not check storage. Check your connection and server version.
        </p>
      )}
      <div className="row">
        <small className="grow">
          {busy
            ? "Checking file sizes..."
            : report &&
              "Checked " + new Date(report.checked).toLocaleTimeString()}
        </small>
        <button aria-disabled={busy} onClick={busy ? undefined : reload}>
          <RefreshCw />
          Refresh sizes
        </button>
      </div>
    </div>
  );
}

export function StorageMeter({
  capacity,
  client,
  local,
  connected,
  refresh,
  reload,
}: Props & {
  capacity: Capacity;
  connected: boolean;
}) {
  const [expanded, toggle] = useState(false);
  return (
    <>
      <Disk
        name={capacity.files === undefined ? "Server disk" : "Database disk"}
        volume={capacity.database}
      />
      {capacity.files !== undefined && (
        <Disk name="File storage disk" volume={capacity.files} />
      )}
      {(!local || connected) && (
        <p>
          <small>
            {local
              ? "Any previous bucket copies are not measured."
              : "Bucket usage above is based on the file index."}{" "}
            Check the provider for actual usage and limits.
          </small>
        </p>
      )}
      <details onToggle={(event) => toggle(event.currentTarget.open)}>
        <summary>Storage breakdown</summary>
        {expanded && (
          <Breakdown
            client={client}
            local={local}
            refresh={refresh}
            reload={reload}
          />
        )}
      </details>
    </>
  );
}
