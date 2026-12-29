import { ArrowRight } from "lucide-react";
import { activityFor, markSeen, unseen, type Update } from "./catchup";
import type { Workspace } from "./session";

const labels = {
  task: "Task",
  doc: "Doc",
  message: "Chat",
  workspace: "Workspace",
  handoff: "Revision",
};

export function CatchUp({
  ws,
  open,
}: {
  ws: Workspace;
  open: (row: Update) => void;
}) {
  const feed = activityFor(ws.p);
  if (!feed?.ready || !feed.rows.length) return null;
  const fresh = unseen(ws.p);
  const recent = fresh.length ? fresh : feed.rows;
  return (
    <details className="catchUp" open={fresh.length > 0}>
      <summary>
        {fresh.length ? "Since your last review" : "Recent team updates"}
        <span>
          {recent.length}
          {feed.truncated ? "+" : ""}
        </span>
      </summary>
      <div className="row">
        <small className="grow">
          Latest update per item from teammates
          {feed.truncated ? ". Showing the newest 50." : "."}
        </small>
        {!!fresh.length && (
          <button
            onClick={() => {
              markSeen(ws.p);
              ws.render();
              void ws.flush();
            }}
          >
            Mark all as seen
          </button>
        )}
      </div>
      <div className="catchList">
        {recent.map((row) => (
          <button
            key={JSON.stringify([row.kind, row.id, row.branch])}
            className="row"
            disabled={row.unavailable}
            onClick={() => open(row)}
          >
            <small>{labels[row.kind]}</small>
            <span className="grow">
              <strong>{row.title}</strong>
              <small>
                {[row.by, row.status, row.branch !== row.title && row.branch]
                  .filter(Boolean)
                  .join(" / ")}
              </small>
            </span>
            <time title={new Date(row.time).toLocaleString()}>
              {new Date(row.time).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })}
            </time>
            {!row.unavailable && <ArrowRight />}
          </button>
        ))}
      </div>
    </details>
  );
}
