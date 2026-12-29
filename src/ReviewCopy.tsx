import { clearText, inReviewScope, copyText as label } from "./edit-review";
import { confirmAction } from "./confirm";
import { useState, useRef, useEffect } from "react";
import { ArrowUpRight, Check } from "lucide-react";
import { Modal } from "./ui";
import type { Workspace } from "./session";
import type { Entry } from "./state";
import { inPool } from "./investigation";

function visible(row: Entry | undefined, ws: Workspace) {
  return row && inReviewScope(row, ws.p) ? row : undefined;
}

function readPair(ws: Workspace, id: string) {
  const copy = visible(
    ws.p.entries.find((e) => e.id === id && e.needsReview),
    ws,
  );
  const original =
    copy?.reviewSource && copy.reviewSource !== copy.id
      ? visible(
          ws.p.entries.find(
            (e) => e.id === copy.reviewSource && e.type === copy.type,
          ),
          ws,
        )
      : undefined;
  return { copy, original };
}

type Field = "title" | "body";

function snapshot(row?: Entry) {
  return (
    row && [
      row.id,
      row.revision,
      row.updated,
      row.title,
      row.body,
      row.stage,
      row.sharedProject,
      row.reviewFields,
      row.reviewPending,
      row.reviewSource,
      row.reviewOriginal,
      row.reviewProject,
    ]
  );
}

export function ReviewCopy({
  ws,
  id,
  close,
  go,
}: {
  ws: Workspace;
  id: string;
  close: () => void;
  go: (page: string, item: string) => void;
}) {
  const { copy, original } = readPair(ws, id);
  const project = ws.p.config?.projectId;
  const stamp = JSON.stringify([project, snapshot(original), snapshot(copy)]);
  const [seen, update] = useState(stamp);
  const [chosen, select] = useState<Field[]>([]);
  const [error, warn] = useState("");
  const changed = stamp !== seen;
  const open = (row: Entry) => {
    close();
    go(row.type === "doc" ? "Docs" : "Tasks", row.id);
  };
  const blocked = () => {
    if (!project)
      return "This project is offline. Keep both or reconnect to share edits.";
    if (!original || !copy) return "The original is unavailable.";
    if (copy.reviewPending)
      return "Waiting for the team to receive your update.";
    if (
      copy.reviewSource !== original.id ||
      (copy.reviewProject ?? copy.sharedProject) !== project
    )
      return "This copy is not linked to this team.";
    if (original.needsReview || inPool(original) || inPool(copy))
      return "Review suggestions or other outstanding copies separately.";
    if (!copy.reviewFields)
      return "There is no common revision on this device. Open the original to edit it manually.";
    if (!ws.readyToCopy || ws.client?.config.projectId !== project)
      return "Reconnect and wait for sync to finish before sharing edits.";
    for (const row of [original, copy]) {
      if (row === copy && !row.sharedProject && row.localOnly) continue;
      if (row.localOnly || row.sharedProject !== project)
        return "Local text stays private. Review it in Team sync first.";
      if (ws.missingCount(row))
        return "Wait for attachments to finish downloading.";
      if (
        row.pendingEvent ||
        row.awaitingEcho ||
        !row.revision ||
        ws.p.entryHeads?.["id:" + row.id] !== row.revision
      )
        return "Waiting for both revisions to sync.";
    }
    return "";
  };
  const newer = original && copy && original.revision !== copy.reviewOriginal;
  const warning = newer
    ? "The original changed since this copy was saved. Someone may already have applied these edits. "
    : "";
  const reason = blocked();
  const editable = !reason;
  const [saving, setSaving] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  function valid() {
    if (!active.current || !copy || changed) return false;
    const latest = readPair(ws, id);
    if (
      latest.copy !== copy ||
      latest.original !== original ||
      seen !==
        JSON.stringify([
          ws.p.config?.projectId,
          snapshot(latest.original),
          snapshot(latest.copy),
        ])
    ) {
      ws.render();
      return false;
    }
    return true;
  }
  async function apply() {
    if (saving || !copy || !valid()) return;
    if (chosen.length) {
      if (!original || blocked()) return;
      const team = ws.session?.project.name || "your team";
      const fields = chosen
        .map((k) => (k === "body" ? "description" : k))
        .join(" and ");
      if (
        !(await confirmAction(
          warning +
            "Share the selected text and replace the full " +
            fields +
            " in the original for everyone in " +
            team +
            "? The previous text will be saved on this device.",
        ))
      )
        return;
      if (!valid() || blocked()) return;
      const { id, revision, title, body, updated, sharedProject } = original;
      const previous = ws.p.beforeReview;
      const history = [
        { id, revision, title, body, updated, sharedProject },
        ...(previous || [])
          .filter(
            (r) =>
              r.sharedProject === project &&
              !(r.id === id && r.revision === revision),
          )
          .slice(0, 9),
        ...(previous || []).filter((r) => r.sharedProject !== project),
      ];
      function rollback() {
        if (ws.p.beforeReview === history) {
          ws.p.beforeReview = previous;
          ws.save();
        }
      }
      setSaving(true);
      warn("");
      ws.p.beforeReview = history;
      try {
        await ws.flush(true);
      } catch {
        rollback();
        warn(
          "The original could not be saved on this device. Nothing was shared.",
        );
        return;
      } finally {
        setSaving(false);
      }
      if (!valid() || blocked() || ws.p.beforeReview !== history)
        return rollback();
      const draft = ws.entryDraft(original);
      for (const key of chosen) draft[key] = label(copy, key);
      if (!draft.title.trim() || ws.edit(draft) !== true) {
        rollback();
        warn(
          "Could not update the original. Both versions are still available.",
        );
        return;
      }
      copy.reviewPending = draft.revision;
    } else copy.needsReview = undefined;
    ws.save();
    close();
  }
  const fields: Field[] = ["title", "body"];
  const rows = original && copy ? [original, copy] : copy ? [copy] : [];
  return (
    <Modal
      title={
        copy?.type === "doc" ? "Compare document edits" : "Compare task edits"
      }
      wide
      locked={saving}
      close={close}
    >
      <section className="copyReview">
        {!copy ? (
          <p role="status">This copy is no longer waiting for review.</p>
        ) : (
          <>
            <p>
              {original
                ? editable
                  ? "Overlapping edits were saved separately. Select fields to update the original."
                  : "Overlapping edits were saved separately."
                : copy.reviewSource
                  ? "The original is unavailable. This copy is still editable."
                  : "This older copy has no recorded original. You can open it separately."}
            </p>
            <div className="reviewRows">
              {rows.map((row) => (
                <article key={row.id}>
                  <header>
                    <strong>
                      {row === original
                        ? "Original"
                        : row.localOnly
                          ? "Local copy"
                          : "Saved copy"}
                    </strong>
                    <button
                      disabled={saving}
                      onClick={() => open(row)}
                      title={row === original ? "Open original" : "Open copy"}
                    >
                      Open <ArrowUpRight />
                    </button>
                  </header>
                  <small>
                    {row.stage ? row.stage + " / " : ""}
                    {new Date(row.updated).toLocaleString()}
                  </small>
                  {fields.map((key) => {
                    const same =
                      original && copy && original[key] === label(copy, key);
                    const selected = row === copy && chosen.includes(key);
                    const unchanged =
                      copy.reviewFields && !copy.reviewFields.includes(key);
                    const empty = key === "title" && !label(row, key).trim();
                    return (
                      <div
                        key={key}
                        className="compareField"
                        data-different={original && !same}
                        data-selected={selected}
                      >
                        <div className="row">
                          <b className="grow">
                            {key === "body" ? "Description" : "Title"}
                          </b>
                          {row === copy &&
                            original &&
                            (same ? (
                              <small>Same</small>
                            ) : unchanged ? (
                              <small>Older value</small>
                            ) : (
                              (editable || selected) &&
                              !empty && (
                                <button
                                  aria-pressed={selected}
                                  disabled={saving || changed}
                                  onClick={() =>
                                    select(
                                      selected
                                        ? chosen.filter((f) => f !== key)
                                        : [...chosen, key],
                                    )
                                  }
                                >
                                  {selected && <Check />} Use{" "}
                                  {key === "body" ? "description" : "title"}
                                </button>
                              )
                            ))}
                        </div>
                        <pre>
                          {(row === copy ? label(row, key) : row[key]) ||
                            "(empty)"}
                        </pre>
                      </div>
                    );
                  })}
                  <small>
                    {row.attachments.length} attached / {ws.missingCount(row)}{" "}
                    pending
                  </small>
                </article>
              ))}
            </div>
            {newer && <p role="alert">{warning}</p>}
            {original && reason && <p role="status">{reason}</p>}
            {changed ? (
              <div role="alert">
                An edit arrived.{" "}
                <button
                  onClick={() => {
                    update(stamp);
                    select([]);
                    warn("");
                  }}
                >
                  Review latest
                </button>
              </div>
            ) : chosen.length ? (
              <p role="status">
                This replaces the full{" "}
                {chosen
                  .map((k) => (k === "body" ? "description" : k))
                  .join(" and ")}{" "}
                for everyone. Attachments and status stay separate. Find the
                previous text in Sync status on this device.
              </p>
            ) : (
              <p>
                Keeping both clears this reminder on this device. Nothing is
                deleted.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </section>
      <footer className="row">
        <button disabled={saving} onClick={close}>
          Close
        </button>
        <span className="grow" />
        {copy && (
          <button
            className="primary"
            disabled={
              saving ||
              changed ||
              !!copy.reviewPending ||
              (!!chosen.length && !editable)
            }
            onClick={apply}
          >
            {chosen.length ? "Update original for team" : "Keep both"}
          </button>
        )}
      </footer>
    </Modal>
  );
}

export function BeforeReview({
  ws,
  close,
}: {
  ws: Workspace;
  close: () => void;
}) {
  const project = ws.p.config?.projectId ?? ws.p.previousLink?.projectId;
  const [notice, notify] = useState("");
  const rows = ws.p.beforeReview?.filter(
    (row) => project && row.sharedProject === project,
  );
  return (
    <Modal title="Text before updates" close={close}>
      <section className="copyReview">
        <p>
          {rows?.length
            ? "The last ten replacements on this device. Select text to copy it back into a task or document."
            : "No replacements saved yet."}{" "}
          Shed also keeps recent task and document text on this device to
          compare overlapping edits.
        </p>
        {notice && <small role="status">{notice}</small>}
        {rows?.map((row, i) => (
          <details key={row.revision} open={i === 0}>
            <summary>
              {row.title} / {new Date(row.updated).toLocaleString()}
            </summary>
            <div className="compareField">
              <pre>{row.body}</pre>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      row.title + "\n\n" + row.body,
                    );
                    notify("Text copied.");
                  } catch {
                    notify(
                      "Clipboard unavailable. Select the text to copy manually.",
                    );
                  }
                }}
              >
                Copy title and description
              </button>
            </div>
          </details>
        ))}
      </section>
      <footer className="row">
        <button
          onClick={async () => {
            if (
              project &&
              (await confirmAction(
                "Clear previous text and comparison history for this project on this device? Some future edits may need manual review. Current tasks and documents will stay unchanged.",
              ))
            ) {
              clearText(ws.p, project);
              ws.save();
              close();
            }
          }}
        >
          Clear saved text
        </button>
        <span className="grow" />
        <button onClick={close}>Close</button>
      </footer>
    </Modal>
  );
}
