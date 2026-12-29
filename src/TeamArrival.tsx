import {
  ArrowRight,
  BookOpen,
  CheckSquare,
  GitCommitHorizontal,
  X,
} from "lucide-react";
import { commit } from "./feedback";
import { inPool } from "./investigation";
import type { Workspace } from "./session";
import type { Entry, Project } from "./state";

export function arrivalItems(p: Project) {
  const id = p.config?.projectId;
  const recent = new Map<Entry["type"], Entry>();
  if (!id) return [];
  const now = Date.now();
  const time = (e: Entry) => (e.updated > now ? 0 : e.updated);
  for (const e of p.entries) {
    if (
      e.deleted ||
      e.localOnly ||
      e.sharedProject !== id ||
      e.needsReview ||
      e.pendingEvent ||
      p.deferredEntries?.["id:" + e.id]
    )
      continue;
    if (e.type === "task") {
      if (inPool(e) || e.stage === "Done") continue;
    } else if (e.type === "handoff") {
      if (!e.branch || !commit(e.body)) continue;
    } else if (e.type !== "doc") continue;
    const last = recent.get(e.type);
    if (
      !last ||
      time(last) < time(e) ||
      (time(last) === time(e) && e.id > last.id)
    )
      recent.set(e.type, e);
  }
  return [recent.get("handoff"), recent.get("task"), recent.get("doc")].filter(
    (e): e is Entry => !!e,
  );
}

export function TeamArrival({
  ws,
  server,
  open,
  dismiss,
  browse,
}: {
  ws: Workspace;
  server: string;
  open: (e: Entry) => void;
  dismiss: () => void;
  browse: () => void;
}) {
  const rows = arrivalItems(ws.p);
  const name = ws.session?.project.name;
  return (
    <section className="teamArrival" aria-label="Welcome to the team">
      <div className="connectedProject row">
        <small className="grow" role="status">
          {name} is shared on {server}
        </small>
        <button className="outline" onClick={browse}>
          View team work
        </button>
        <button onClick={dismiss} title="Dismiss connection notice">
          <X />
        </button>
      </div>
      <h1>Welcome to {name}</h1>
      <p>
        {rows.length
          ? "Recent work from your team"
          : "You're connected. Open Team work to see shared workspaces and conversations."}
      </p>
      {rows.map((e) => {
        const revision = e.type === "handoff",
          task = e.type === "task";
        const Icon = revision
          ? GitCommitHorizontal
          : task
            ? CheckSquare
            : BookOpen;
        return (
          <button key={e.id} className="arrivalItem" onClick={() => open(e)}>
            <Icon />
            <span>
              <strong dir="auto">{e.title}</strong>
              <small>
                {[
                  revision
                    ? "Shared version"
                    : task
                      ? e.stage || "Task"
                      : "Project doc",
                  e.creator,
                  e.branch,
                  revision && e.body.slice(0, 8),
                ]
                  .filter(Boolean)
                  .join(" / ")}
              </small>
            </span>
            <span>
              {revision ? "Review version" : task ? "Open task" : "Read doc"}
            </span>
            <ArrowRight />
          </button>
        );
      })}
      <small>
        New team chats and tasks sync here. Use Git to share file changes.
      </small>
    </section>
  );
}
