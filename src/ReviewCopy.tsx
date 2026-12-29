import { useState } from "react";
import { ArrowUpRight, Check } from "lucide-react";
import { Modal } from "./ui";
import type { Workspace } from "./session";
import type { Entry } from "./state";
import { inPool } from "./investigation";

function visible(row: Entry | undefined, ws: Workspace) {
  return row &&
    !row.deleted &&
    (!row.sharedProject || row.sharedProject === ws.p.config?.projectId) &&
    (row.type === "doc" || row.type === "task")
    ? row
    : undefined;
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
    ]
  );
}

function label(row: Entry, field: Field) {
  return field === "title" && row.reviewSource
    ? row.title.replace(/ \((?:conflict|local) copy\)$/, "")
    : row[field];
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
  const ready = (row: Entry) =>
    !!project &&
    row.sharedProject === project &&
    !row.awaitingEcho &&
    !row.pendingEvent &&
    !row.localOnly &&
    !ws.missingCount(row) &&
    ws.p.entryHeads?.["id:" + row.id] === row.revision &&
    !inPool(row);
  const editable = !!(
    original &&
    copy &&
    ws.client?.connected &&
    ws.client.config.projectId === project &&
    ready(original) &&
    ready(copy) &&
    !original.needsReview
  );
  function apply() {
    if (!copy || changed || !project) return;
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
      return;
    }
    if (chosen.length) {
      if (!original || !editable) return;
      const draft = ws.entryDraft(original);
      for (const key of chosen) draft[key] = label(copy, key);
      if (!draft.title.trim() || ws.edit(draft) !== true) {
        warn(
          "Could not update the original. Both versions are still available.",
        );
        return;
      }
    }
    copy.needsReview = undefined;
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
                : "The original is unavailable. This copy is still editable."}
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
                            ) : (
                              editable &&
                              !empty && (
                                <button
                                  aria-pressed={selected}
                                  disabled={changed}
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
                Update the team {copy.type === "doc" ? "document" : "task"} with
                the selected text. Both entries keep their own attachments,
                status and links.
              </p>
            ) : (
              <p>
                {original &&
                  !editable &&
                  "Only fully synced tasks and documents can exchange text. "}
                Keeping both clears this reminder on this device. Nothing is
                deleted.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </section>
      <footer className="row">
        <button onClick={close}>Close</button>
        <span className="grow" />
        {copy && (
          <button
            className="primary"
            disabled={changed || !project || (!!chosen.length && !editable)}
            onClick={apply}
          >
            {chosen.length ? "Update original for team" : "Keep both"}
          </button>
        )}
      </footer>
    </Modal>
  );
}
