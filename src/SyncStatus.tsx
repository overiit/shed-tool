import { hiddenChanges, privateRunPath } from "./private-paths";
import { inReviewScope, savedText } from "./edit-review";
import { useState, useEffect } from "react";
import { Cloud, CloudOff, CloudAlert, Users } from "lucide-react";
import { compatible } from "../sync/version";
import type { FailedItem } from "../sync/outbox";
import type { Workspace } from "./session";
import { ReviewCopy, BeforeReview } from "./ReviewCopy";
import { Pop } from "./controls";

type Queue = {
  client: Workspace["client"];
  pending: number;
  files: number;
  failed: FailedItem[];
  downloads: ReturnType<Workspace["pendingMedia"]>;
  error: boolean;
};

function useQueue(ws: Workspace) {
  const { client, status } = ws;
  const [snapshot, show] = useState<Queue>();
  const [tick, refresh] = useState(0);
  useEffect(() => {
    if (!client) return;
    let active = true;
    let timer: number;
    let timeout: number;
    async function read() {
      if (!client) return;
      try {
        const [summary, failed] = await Promise.race([
          Promise.all([client.queueSummary(), client.failed()]),
          new Promise<never>((_, reject) => {
            timeout = window.setTimeout(
              () => reject(Error("Queue timeout")),
              8000,
            );
          }),
        ]);
        if (active)
          show({
            client,
            ...summary,
            failed,
            downloads: ws.pendingMedia(),
            error: false,
          });
      } catch {
        if (active)
          show((old) => ({
            client,
            pending: old?.client === client ? old.pending : 0,
            files: old?.client === client ? old.files : 0,
            failed: old?.client === client ? old.failed : [],
            downloads: ws.pendingMedia(),
            error: true,
          }));
      } finally {
        clearTimeout(timeout);
      }
      if (active) timer = window.setTimeout(read, 2000);
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(timeout);
    };
  }, [ws, client, status, tick]);
  return {
    queue: client && snapshot?.client === client ? snapshot : undefined,
    refresh: () => refresh((n) => n + 1),
  };
}

export function SyncStatus({
  root,
  ws,
  panel,
  go,
}: {
  root?: string;
  ws: Workspace;
  panel: (name: string) => void;
  go: (page: string, item: string) => void;
}) {
  const { client, session, status, p } = ws;
  const { queue, refresh } = useQueue(ws);
  const [backups, showBackups] = useState(false);
  const [review, compare] = useState<string>();
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const linked = !!p.config;
  const connected = linked && !!client && status === "Connected";
  const connecting = linked && (ws.connecting || status === "Reconnecting");
  const incompatible = session?.version && !compatible(session.version);
  const offline =
    !connected && !connecting && linked && status.startsWith("Offline");
  const rejected = queue?.failed ?? [];
  const downloads = queue?.downloads ?? [];
  const missing = downloads
    .filter((item) => item.failed)
    .sort((a, b) => Number(!!b.retry) - Number(!!a.retry));
  const pending = queue?.pending ?? 0;
  const updates = pending - (queue?.files || 0);
  const local = linked ? ws.localEntries() : [];
  const copies = p.entries.filter((e) => e.needsReview && inReviewScope(e, p));
  const waiting =
    linked &&
    p.entries.some(
      (e) => e.awaitingEcho && e.sharedProject === p.config?.projectId,
    );
  const attention = !!(
    queue?.error ||
    rejected.length ||
    missing.length ||
    copies.length ||
    incompatible ||
    (linked && !connecting && !connected && !offline)
  );
  const label = !linked
    ? "Local only"
    : connecting
      ? "Connecting"
      : offline
        ? "Offline"
        : attention
          ? "Needs attention"
          : !queue
            ? "Checking sync"
            : pending || waiting || downloads.length
              ? "Syncing"
              : "Connected";
  const detail = linked
    ? rejected.length
      ? "Rejected updates"
      : missing.length
        ? "Missing files"
        : pending
          ? pending + " queued"
          : copies.length
            ? "Review copies"
            : offline && client
              ? "Trying again"
              : local.length
                ? local.length + " local only"
                : ""
    : "";
  const Icon = offline || !linked ? CloudOff : attention ? CloudAlert : Cloud;
  async function attempt(action: () => Promise<unknown>) {
    if (busy) return;
    wait(true);
    warn("");
    try {
      await action();
      refresh();
    } catch (reason) {
      warn(
        reason instanceof Error
          ? reason.message
          : "Could not retry. Check the connection in Team sync.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Pop
        title="Sync status"
        cls="syncButton"
        label={
          <>
            <Icon />
            <span data-warning={attention || offline} aria-live="polite">
              {label}
              {detail && <small>{detail}</small>}
            </span>
          </>
        }
      >
        {(close) => {
          const open = (name: string) => {
            close();
            panel(name);
          };
          return (
            <section className="syncSummary">
              <strong>
                {linked && session?.storage !== "Offline"
                  ? session?.project.name || "Team sync"
                  : "Team sync"}
              </strong>
              <p>
                {!linked
                  ? "No server linked. Shed is not syncing chats, docs or tasks with teammates."
                  : incompatible
                    ? "Sync paused. Your app and server need compatible versions."
                    : connected
                      ? attention
                        ? "Connected. Some changes still need review."
                        : "Connected. Shared chats, tasks and documents sync with your team."
                      : connecting
                        ? "Checking the connection to your team."
                        : offline && client
                          ? "Can't reach your team. Shed retries automatically. You can keep working locally."
                          : "Sync paused. Check server access in Team sync."}
              </p>
              {linked && (
                <>
                  <div className="queueDetails" role="status">
                    {queue?.error ? (
                      "Could not read the upload queue."
                    ) : !queue ? (
                      client ? (
                        "Checking queue..."
                      ) : (
                        "Queue unavailable"
                      )
                    ) : (
                      <>
                        <strong>
                          {pending
                            ? pending + " queued for upload"
                            : waiting
                              ? "Waiting for confirmation"
                              : rejected.length
                                ? "Upload needs review"
                                : "No queued uploads"}
                        </strong>
                        {queue.files > 0 && (
                          <small>
                            {updates > 0 &&
                              updates +
                                (updates === 1
                                  ? " update and "
                                  : " updates and ")}
                            {queue.files} {queue.files === 1 ? "file" : "files"}
                          </small>
                        )}
                        {!!downloads.length && (
                          <small>
                            {downloads.length} pending attachment updates
                          </small>
                        )}
                      </>
                    )}
                    {connected && (
                      <small>
                        {ws.peers.length === 0
                          ? "No teammates online"
                          : ws.peers.length === 1
                            ? "1 teammate online"
                            : ws.peers.length + " teammates online"}
                      </small>
                    )}
                  </div>
                  {p.config &&
                    (p.config.shareTyping ||
                      p.config.shareCursor ||
                      p.config.shareFilenames) && (
                      <small>
                        Sharing preferences -{" "}
                        {[
                          p.config.shareCursor && "cursor position",
                          p.config.shareTyping && "text while typing",
                          p.config.shareFilenames &&
                            (root &&
                            (hiddenChanges(root) ||
                              privateRunPath(root, p.privateRuns))
                              ? "filenames paused until workspace is clean"
                              : "changed filenames"),
                        ]
                          .filter(Boolean)
                          .join(", ")}
                        .
                      </small>
                    )}
                  {offline && client && (
                    <button onClick={client.retryNow}>Retry now</button>
                  )}
                  {!client && !connecting && p.config && (
                    <button
                      disabled={busy}
                      onClick={() => attempt(() => ws.connect(p.config!))}
                    >
                      Retry connection
                    </button>
                  )}
                  {queue?.error && (
                    <button onClick={refresh}>Refresh queue</button>
                  )}
                  {!!rejected.length && (
                    <>
                      <strong>Rejected updates</strong>
                      <p>
                        Retry files before their messages. Review older versions
                        before sending again.
                      </p>
                      {[...rejected]
                        .sort((a, b) => Number(b.file) - Number(a.file))
                        .slice(0, 3)
                        .map((item) => (
                          <button
                            key={item.seq}
                            disabled={
                              busy ||
                              !connected ||
                              queue?.error ||
                              (!item.file && rejected.some((f) => f.file))
                            }
                            onClick={() =>
                              attempt(async () => {
                                const entry =
                                  item.entry &&
                                  p.entries.find((e) => e.id === item.entry);
                                if (
                                  item.entry &&
                                  (!entry || entry.revision !== item.revision)
                                ) {
                                  open("Team sync");
                                  return;
                                }
                                await client!.resolveFailed(item.seq, true);
                              })
                            }
                          >
                            <span>
                              {item.title}
                              <small>{item.reason}</small>
                            </span>
                            <b>
                              {item.entry &&
                              !p.entries.some(
                                (e) =>
                                  e.id === item.entry &&
                                  e.revision === item.revision,
                              )
                                ? "Review"
                                : "Retry"}
                            </b>
                          </button>
                        ))}
                      {rejected.length > 3 && (
                        <button onClick={() => open("Team sync")}>
                          Review more rejected updates
                        </button>
                      )}
                    </>
                  )}
                  {!!missing.length && (
                    <>
                      <strong>Files not downloaded</strong>
                      {missing.map((item) => (
                        <button
                          key={item.id}
                          disabled={!connected || !item.retry}
                          onClick={() => {
                            item.retry?.();
                            refresh();
                          }}
                        >
                          <span>{item.label}</span>
                          <b>Retry</b>
                        </button>
                      ))}
                    </>
                  )}
                  {!!local.length && (
                    <button onClick={() => open("Team sync")}>
                      <span>
                        Review {local.length} local{" "}
                        {local.length === 1 ? "change" : "changes"}
                        <small>
                          {rejected.length
                            ? "May include rejected updates. Check before sharing again."
                            : "Choose what to share in Team sync."}
                        </small>
                      </span>
                    </button>
                  )}
                </>
              )}
              {!!copies.length && (
                <>
                  <strong>Review copies</strong>
                  <p>
                    Two versions were kept. Compare them before editing or
                    archiving a copy.
                  </p>
                  {copies.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => {
                        close();
                        compare(item.id);
                      }}
                    >
                      {item.title}
                      {item.reviewPending && " (update pending)"}
                    </button>
                  ))}
                </>
              )}
              <p>Push Git commits separately to share project files.</p>
              {error && <p role="alert">{error}</p>}
              {savedText(p) && (
                <button
                  onClick={() => {
                    close();
                    showBackups(true);
                  }}
                >
                  Text before updates
                </button>
              )}
              <div className="syncLinks">
                <button onClick={() => open("Server projects")}>
                  Server projects
                </button>
                <button onClick={() => open("Team sync")}>
                  Manage team sync
                </button>
              </div>
            </section>
          );
        }}
      </Pop>
      {backups && <BeforeReview ws={ws} close={() => showBackups(false)} />}
      {review && (
        <ReviewCopy
          key={review}
          ws={ws}
          id={review}
          go={go}
          close={() => compare(undefined)}
        />
      )}
      <button onClick={() => panel("Server projects")} title="Server projects">
        <Users />
        Server projects
      </button>
    </>
  );
}
