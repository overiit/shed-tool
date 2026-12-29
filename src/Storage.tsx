import { useEffect, useRef, useState, useMemo } from "react";
import { HardDrive, Cloud } from "lucide-react";
import { HttpError, type SyncClient } from "../sync/client";
import type { StorageStatus } from "../sync/storage-api";
import { confirmAction } from "./confirm";
import { formatBytes, StorageMeter } from "./StorageUsage";

type Props = {
  client: SyncClient;
  owner: boolean;
  notify: (message: string) => void;
};
let view = 0;
export function Storage(props: Props) {
  const scope = useMemo(() => ++view, [props.client, props.owner]);
  return <StorageSettings key={scope} {...props} />;
}
function StorageSettings({ client, owner, notify }: Props) {
  const [status, setStatus] = useState<StorageStatus>();
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [refresh, check] = useState(0);
  const revision = useRef(0);
  const moving = status?.migration.state === "copying";
  useEffect(() => {
    if (busy) return;
    let alive = true;
    let timer = 0;
    async function poll() {
      const version = revision.current;
      try {
        const next = await client.storage();
        if (alive && version === revision.current) {
          setStatus(next);
          setStale(false);
        }
      } catch (error) {
        if (alive && version === revision.current) {
          if (error instanceof HttpError && error.code < 500)
            setStatus(undefined);
          setStale(true);
        }
      } finally {
        if (alive) timer = window.setTimeout(poll, moving ? 1200 : 10000);
      }
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [client, moving, busy, refresh]);
  async function change(
    operation: () => Promise<StorageStatus>,
    message?: string,
  ) {
    const version = ++revision.current;
    setBusy(true);
    setError("");
    try {
      const next = await operation();
      if (version === revision.current) {
        setStatus(next);
        setEditing(false);
        if (message) notify(message);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Storage operation failed.");
    } finally {
      setBusy(false);
    }
  }
  if (!status)
    return <p>Storage details unavailable. Retrying automatically.</p>;
  const { active, remote, connected, migration } = status;
  const local = active === "local";
  const destination = local ? "hosted bucket" : "local server";
  const disabled = busy || moving || status.verifying || stale;
  const name = local ? "Local S3" : remote?.bucket || "Hosted bucket";
  return (
    <section style={{ paddingBlock: 12, borderBlock: "1px solid var(--line)" }}>
      {stale && (
        <p role="status">
          Showing the last storage readings. Retrying automatically.
        </p>
      )}
      <div className="row wrap">
        {local ? <HardDrive /> : <Cloud />}
        <strong className="grow">{name}</strong>
        <small>
          {status.count} indexed {status.count === 1 ? "file" : "files"} /{" "}
          {formatBytes(status.bytes)}
        </small>
      </div>
      {owner && status.capacity && (
        <StorageMeter
          key={active}
          capacity={status.capacity}
          local={local}
          connected={connected}
          client={client}
          refresh={refresh}
          reload={() => check(refresh + 1)}
        />
      )}
      {!connected && (
        <p>
          {local
            ? "No hosted bucket connected. We recommend S3 or Cloudflare R2 for shared projects."
            : "Hosted credentials unavailable. Reconnect the original bucket to recover access."}
        </p>
      )}
      {local && connected && (
        <p>Connected to {remote?.bucket}. Files are still stored locally.</p>
      )}
      {status.verifying && <p role="status">Checking bucket access...</p>}
      {moving && (
        <div role="status">
          <p>
            Verified {migration.copied} of {migration.total} files. Uploads are
            paused.
          </p>
          <progress value={migration.copied} max={migration.total || 1} />
          {owner && (
            <button
              disabled={busy || stale}
              onClick={() => change(() => client.cancelMigration())}
            >
              Cancel migration
            </button>
          )}
        </div>
      )}
      {migration.state === "failed" && (
        <p role="alert">
          Migration stopped. The original storage is still active. Check access
          and disk space, then retry.
        </p>
      )}
      {migration.state === "cancelled" && (
        <p>Migration cancelled. The original storage is still active.</p>
      )}
      {migration.state === "complete" && (
        <p>Migration complete. Source copies have been retained.</p>
      )}
      <details>
        <summary>Attachment storage</summary>
        {remote && (
          <p>
            {remote.endpoint}
            <br />
            Bucket {remote.bucket} / {remote.region}
            <br />
            Access key ID {remote.accessKeyId}
          </p>
        )}
        {owner ? (
          <div style={{ display: "grid", gap: 10 }}>
            {!editing && (
              <button
                className="outline"
                disabled={disabled}
                onClick={() => setEditing(true)}
              >
                {remote ? "Update bucket credentials" : "Connect S3 or R2"}
              </button>
            )}
            {editing && (
              <form
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fields = new FormData(e.currentTarget);
                  const value = (name: string) =>
                    String(fields.get(name) || "").trim();
                  const input = {
                    endpoint: value("endpoint"),
                    bucket: value("bucket"),
                    region: value("region"),
                    accessKeyId: value("accessKeyId"),
                    secretAccessKey: value("secretAccessKey"),
                  };
                  const secret = e.currentTarget.elements.namedItem(
                    "secretAccessKey",
                  ) as HTMLInputElement;
                  secret.value = "";
                  void change(
                    () => client.configureStorage(input),
                    "Bucket verified",
                  );
                }}
              >
                <label>
                  S3 endpoint
                  <input
                    name="endpoint"
                    type="url"
                    required
                    autoComplete="off"
                    defaultValue={remote?.endpoint}
                    readOnly={!local}
                    placeholder="https://account.r2.cloudflarestorage.com"
                  />
                </label>
                <label>
                  Bucket name
                  <input
                    name="bucket"
                    required
                    readOnly={!local}
                    defaultValue={remote?.bucket}
                  />
                </label>
                <label>
                  Region
                  <input
                    name="region"
                    required
                    defaultValue={remote?.region || "auto"}
                  />
                </label>
                <label>
                  Access key ID
                  <input
                    name="accessKeyId"
                    required
                    autoComplete="off"
                    defaultValue={remote?.accessKeyId}
                  />
                </label>
                <label>
                  Secret access key
                  <input
                    name="secretAccessKey"
                    required
                    type="password"
                    autoComplete="new-password"
                  />
                </label>
                <small>
                  Use a private bucket. Its name, endpoint and key ID are
                  visible to project members. Only the server keeps the secret.
                  Verification writes and reads a temporary object.
                </small>
                <div className="row" style={{ marginTop: 12 }}>
                  <button className="primary" disabled={disabled}>
                    {busy ? "Verifying..." : "Verify and connect"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditing(false);
                      setError("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {!editing && (connected || !local) && (
              <button
                className="primary"
                disabled={disabled}
                onClick={async () => {
                  if (
                    await confirmAction(
                      "Copy " +
                        status.count +
                        " files to the " +
                        destination +
                        "? Uploads pause until every file is verified. The source copies will remain available.",
                    )
                  )
                    void change(() =>
                      client.migrateStorage(local ? "remote" : "local"),
                    );
                }}
              >
                Migrate to {destination}
              </button>
            )}
            {!editing &&
              remote &&
              local &&
              !status.managedByServer &&
              status.configuredBy !== "environment" && (
                <button
                  disabled={disabled}
                  onClick={async () => {
                    if (
                      await confirmAction(
                        "Forget the hosted credentials? Bucket contents will be kept.",
                      )
                    )
                      void change(
                        () => client.forgetStorage(),
                        "Hosted bucket disconnected",
                      );
                  }}
                >
                  Disconnect bucket
                </button>
              )}
            {error && <p role="alert">{error}</p>}
          </div>
        ) : (
          <p>The server owner manages credentials and migration.</p>
        )}
      </details>
    </section>
  );
}
