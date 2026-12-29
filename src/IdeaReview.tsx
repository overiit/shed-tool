import { useEffect, useState } from "react";
import { Chips, Modal } from "./ui";
import {
  assemble,
  available,
  duplicate,
  likelyMatch,
  openTask,
  photoEvidence,
  usable,
  type Evidence,
} from "./idea-review";
import { inPool } from "./investigation";
import { localFile } from "./files";
import { git, type Repo, type Commit } from "./native";
import type { Attachment } from "./media";
import type { Entry } from "./state";
import type { Workspace } from "./session";

export function IdeaReview({
  ws,
  row,
  repo,
  close,
  preview,
}: {
  ws: Workspace;
  row: Entry;
  repo: Repo;
  close: () => void;
  preview: (a: Attachment) => void;
}) {
  const capture = () =>
    available(ws.p).map((e) => ({
      ...ws.entryDraft(e),
      attachments: e.attachments.slice(),
    }));
  const [snapshot, reset] = useState(capture);
  const similar = (task: Entry) => likelyMatch(row.title, task.title);
  const ordered = snapshot
    .filter((e) => e.id !== row.id)
    .sort((a, b) => Number(similar(b)) - Number(similar(a)));
  const tasks = ordered.filter(openTask);
  const ideas = ordered.filter(inPool);
  const [mode, setMode] = useState<"new" | "link" | "keep">(
    tasks.some(similar) ? "link" : "new",
  );
  const [destination, setDestination] = useState(
    duplicate(ws.p, row)?.id || tasks.find(similar)?.id || "",
  );
  const [title, rename] = useState(row.title);
  const [ids, pick] = useState<string[]>([]);
  const [error, fail] = useState("");
  const [commits, load] = useState<Commit[]>();
  const [failed, setFailed] = useState(false);
  const [branch] = useState(repo.root);
  useEffect(() => {
    let active = true;
    git<Commit[]>(branch, "history", { limit: 30 })
      .then((v) => {
        if (active) load(v);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [branch]);
  const documents = () =>
    ws.p.entries
      .filter((e) => e.type === "doc" && usable(ws.p, e))
      .map((doc) => ({
        id: "doc/" + doc.id + "/" + (doc.revision || doc.updated),
        label: "Document / " + doc.title,
        description: doc.body,
        doc: { ...doc },
      }));
  const [docs, redraw] = useState(documents);
  const [photos, retake] = useState(() => photoEvidence(ws.p));
  const history =
    commits?.map((c) => ({
      id: "git/" + c.id,
      label: "Commit " + c.id.slice(0, 8) + " / " + c.message.split("\n")[0],
      description: c.id,
    })) || [];
  const source = snapshot.find((e) => e.id === row.id);
  const target =
    mode === "link" ? tasks.find((t) => t.id === destination) : source;
  const extras =
    mode === "keep" ? [] : ideas.filter((e) => ids.includes("Include/" + e.id));
  const used = new Set([
    ...(target?.evidenceIds ?? []),
    ...extras.flatMap((e) => e.evidenceIds ?? []),
    ...(source?.evidenceIds ?? []),
  ]);
  const evidence: Evidence[] = [...docs, ...photos, ...history].filter(
    (e) => ids.includes(e.id) && !used.has(e.id),
  );
  const [partial, allowPartial] = useState(false);
  const current = available(ws.p);
  const missing = current.filter(
    (e) =>
      (source?.id === e.id ||
        extras.some((item) => item.id === e.id) ||
        target?.id === e.id) &&
      ws.missingCount(e) > 0,
  );
  const pending = missing.length
    ? ws
        .pendingMedia()
        .filter((e) => missing.some((x) => x.id === e.id) && !!e.retry)
    : [];
  const omitted = missing.some((e) => e.id !== target?.id);
  const key = JSON.stringify([
    title,
    mode,
    ids,
    destination,
    missing.map((e) => e.id),
  ]);
  useEffect(() => {
    fail("");
    allowPartial(false);
  }, [key]);
  function refresh() {
    const next = capture();
    const newer = next.find((item) => item.id === row.id);
    if (newer && source?.title === title) rename(newer.title);
    reset(next);
    redraw(documents());
    retake(photoEvidence(ws.p));
    allowPartial(false);
    fail("");
  }
  const stale =
    !source ||
    !inPool(source) ||
    [source, ...extras, ...(target ? [target] : [])].some((e) => {
      const now = current.find((x) => x.id === e.id);
      return (
        !now ||
        now.revision !== e.revision ||
        now.updated !== e.updated ||
        now.stage !== e.stage ||
        now.attachments.length !== e.attachments.length
      );
    }) ||
    evidence.some((e) => {
      if (e.doc)
        return !ws.p.entries.some(
          (d) =>
            d.id === e.doc?.id &&
            usable(ws.p, d) &&
            d.revision === e.doc.revision &&
            d.updated === e.doc.updated,
        );
      if (e.item)
        return !photoEvidence(ws.p).some(
          (a) =>
            a.id === e.id &&
            a.description === e.description &&
            a.item?.url === e.item?.url,
        );
      return branch !== repo.root;
    });
  const collision = mode === "new" && duplicate(ws.p, { ...row, title });
  const problem = stale
    ? !source || !inPool(source)
      ? "This idea is no longer available in the pool."
      : "A source has changed. Refresh and check your selection."
    : omitted && !partial
      ? "Some files are not on this device."
      : collision
        ? "A task already has this title. Link it or choose a different title."
        : "";
  function submit() {
    if (!source || !target || problem) return;
    try {
      const files = evidence.map((e) =>
        e.doc
          ? {
              ...e,
              item: localFile(
                new File(
                  [e.description],
                  (e.doc.title.replace(/[^\w -]/g, "_").slice(0, 80) ||
                    "Document") + ".md",
                  { type: "text/markdown" },
                ),
              ),
            }
          : e,
      );
      ws.edit(
        assemble(
          target,
          [source, ...extras],
          files,
          mode === "new" ? title.trim() : target.title,
          mode === "keep",
        ),
      );
      close();
      ws.notify(
        mode === "keep"
          ? "Evidence added to suggestion"
          : mode === "link"
            ? "Added to " + target.title
            : "Added to the task board",
      );
    } catch (e) {
      fail(String(e));
    }
  }
  function checkbox(id: string, label: string) {
    return (
      <input
        type="checkbox"
        aria-label={label}
        checked={ids.includes(id) && !used.has(id)}
        disabled={used.has(id)}
        onChange={(e) =>
          pick(
            e.target.checked
              ? [...ids, id]
              : ids.filter((value) => value !== id),
          )
        }
      />
    );
  }
  function evidenceList(list: Evidence[]) {
    return list.map((e) => (
      <div key={e.id}>
        <label>
          {checkbox(e.id, e.label)}
          <span>
            {e.label}
            {used.has(e.id) && <small> / Already included</small>}
          </span>
        </label>
        {!e.id.startsWith("git/") && (
          <details>
            <summary>Read {e.doc ? "document" : "note"}</summary>
            <p>{e.description}</p>
          </details>
        )}
        {e.item && <Chips items={[e.item]} show={preview} />}
      </div>
    ));
  }
  return (
    <Modal title="Review suggestion" close={close} wide>
      <section className="ideaReview">
        <div>
          <strong>{source?.title}</strong>
          <p>{source?.body}</p>
          <Chips items={source?.attachments ?? []} show={preview} />
          {mode !== "keep" && !!ideas.length && (
            <>
              <h3>Combine ideas</h3>
              {ideas.map((e) => (
                <div key={e.id}>
                  <label>
                    {checkbox("Include/" + e.id, e.title)}
                    <span>
                      {e.title} {similar(e) && <small>Similar title</small>}
                    </span>
                  </label>
                  <p>{e.body}</p>
                  <Chips items={e.attachments} show={preview} />
                </div>
              ))}
            </>
          )}
        </div>
        <div>
          <h3>Destination</h3>
          <div className="row wrap">
            <button
              aria-pressed={mode === "new"}
              onClick={() => setMode("new")}
            >
              New task
            </button>
            {!!tasks.length && (
              <button
                aria-pressed={mode === "link"}
                onClick={() => setMode("link")}
              >
                Existing task
              </button>
            )}
            <button
              aria-pressed={mode === "keep"}
              onClick={() => setMode("keep")}
            >
              Evidence only
            </button>
          </div>
          {mode === "new" ? (
            <input
              aria-label="Task title"
              value={title}
              onChange={(e) => rename(e.target.value)}
            />
          ) : mode === "link" ? (
            <>
              <select
                aria-label="Existing task"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              >
                <option value="">Select a task</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
              {target && (
                <>
                  <small>
                    {similar(target) ? "Similar title / " : ""}
                    {target.stage || "To do"}
                  </small>
                  <p>{target.body}</p>
                  <Chips items={target.attachments} show={preview} />
                </>
              )}
            </>
          ) : null}
          <small>
            {mode === "keep"
              ? "Keep this suggestion in the pool and add the selected references."
              : "The descriptions and files go into one task. Source investigations stay linked."}
          </small>
          <h3>Add evidence</h3>
          {!!photos.length && (
            <details>
              <summary>Screenshot notes ({photos.length})</summary>
              {evidenceList(photos)}
            </details>
          )}
          {!!docs.length && (
            <details>
              <summary>Project docs ({docs.length})</summary>
              <small>Includes a text snapshot without attachments.</small>
              {evidenceList(docs)}
            </details>
          )}
          <details>
            <summary>Recent commits / {repo.branch}</summary>
            {history.length ? (
              evidenceList(history)
            ) : (
              <small>
                {failed
                  ? "History unavailable."
                  : commits
                    ? "No commits yet."
                    : "Loading..."}
              </small>
            )}
          </details>
          {ws.p.config && (
            <p>All team members can read the selected content.</p>
          )}
        </div>
      </section>
      {!!missing.length && (
        <div>
          <small>
            Waiting for files from{" "}
            {missing.map((item) => item.title).join(", ")}. Existing task files
            stay on the server.
          </small>
          {pending.map((e) => (
            <button key={e.id} onClick={e.retry}>
              Retry {e.label}
            </button>
          ))}
          {omitted && (
            <label className="row">
              <input
                type="checkbox"
                checked={partial}
                onChange={(e) => allowPartial(e.target.checked)}
              />
              Include only downloaded files from linked ideas
            </label>
          )}
        </div>
      )}
      {(problem || error) && (
        <p role="alert">
          {problem || error}{" "}
          {stale && !!source && inPool(source) && (
            <button className="outline" onClick={refresh}>
              Refresh review
            </button>
          )}
        </p>
      )}
      <footer className="row">
        <small className="grow">
          {extras.length + 1} {extras.length ? "ideas" : "idea"} /{" "}
          {evidence.length} {evidence.length === 1 ? "reference" : "references"}
        </small>
        <button onClick={close}>Cancel</button>
        <button
          className="primary"
          disabled={
            !target ||
            !!problem ||
            (mode === "new" && !title.trim()) ||
            (mode === "keep" && !evidence.length)
          }
          onClick={submit}
        >
          {mode === "keep"
            ? "Add evidence"
            : mode === "link"
              ? "Add to task"
              : "Create task"}
        </button>
      </footer>
    </Modal>
  );
}
