import { useEffect, useState, useRef } from "react";
import { GitBranch, ArrowDownToLine, Copy, RefreshCw } from "lucide-react";
import { git, slug, type Repo, type Tree } from "./native";
import type { Report } from "./SharedWorkspaces";
import { addChat, uuid, type Entry, type Message } from "./state";
import type { Workspace } from "./session";

export function copyMessages(
  rows: Message[],
  thread: string,
  branch: string,
): Message[] {
  const visible = rows.filter(
    (m) => !m.privateChat && !m.attachments.some((a) => a.privateChat),
  );
  const ids = new Map(visible.map((m) => [m.id, uuid()]));
  return visible.map((m) => ({
    ...m,
    id: ids.get(m.id)!,
    thread,
    branch,
    parent: m.parent ? ids.get(m.parent) : undefined,
    checkpoint: undefined,
    runnerOrigin: undefined,
    remoteAction: undefined,
    live: undefined,
    state: m.state === "working" ? "interrupted" : m.state,
    sharedProject: undefined,
  }));
}
export type SharedRequest = {
  row: Entry;
  reports?: Report[];
  project?: string;
  local?: Tree;
};
type PartialCopy = {
  branch: string;
  path: string;
  target: string;
  chat?: string;
};
const issues = {
  auth: "Git could not authenticate. Check your account and repository access, then try again.",
  timeout: "Git took too long to respond. Check your network and try again.",
  refs: "Git could not update a remote branch reference. Check for an active Git operation or an obsolete branch with a conflicting name. Review old branches before pruning them.",
  storage:
    "Git cannot write to this repository. Check disk space and folder permissions.",
  error:
    "Git could not check the pushed version. Verify the configured remote and try again.",
};
type Review = {
  source: "live" | "missing" | "offline" | "unconfigured" | keyof typeof issues;
  remote: string;
  pushed?: string;
  target?: string;
  summary: string;
  localSummary: string;
  local?: string;
  relation: "same" | "behind" | "ahead" | "different" | "new";
  count: number;
  dirty: boolean;
  path?: string;
  missing: boolean;
};
const short = (sha: string) => sha.slice(0, 8);

export function SharedRevision({
  ws,
  root,
  request,
  open,
  back,
}: {
  ws: Workspace;
  root: string;
  request: SharedRequest;
  open: (path: string, thread?: string) => Promise<unknown>;
  back: () => void;
}) {
  const { row, reports, project, local } = request,
    name = row.branch!,
    expected = row.type === "handoff" ? row.body : undefined;
  const [info, setInfo] = useState<Review>(),
    [attempt, retry] = useState(0),
    [running, wait] = useState(""),
    [error, fail] = useState("");
  const partial = useRef<PartialCopy | undefined>(undefined);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setInfo(undefined);
    fail("");
    git<Review>(root, "sharedRevision", { name, expected })
      .then((v) => {
        if (active) setInfo(v);
      })
      .catch((e) => {
        if (active) fail(String(e));
      });
    return () => {
      active = false;
    };
  }, [root, request, attempt]);
  const live = info?.source === "live",
    same = info?.relation === "same",
    hasLocal = info
      ? !!info.local && !info.missing
      : !!local?.path && !local.prunable,
    busy = !!running;
  const update =
    !!info?.target &&
    live &&
    info.target === info.pushed &&
    info.relation === "behind" &&
    !info.dirty;
  const get =
    !!info?.target &&
    live &&
    info.target === info.pushed &&
    !hasLocal &&
    !info.path;
  const localTitle =
    same && !info?.dirty ? "Open workspace" : "Open my version";
  const canCopy = info?.target && (!same || info.dirty) && !get;
  async function apply(choice: "update" | "local" | "copy" | "get") {
    if ((!info && choice !== "local") || busy) return;
    fail("");
    wait(
      choice === "update" ? "Updating workspace..." : "Opening workspace...",
    );
    try {
      const ensure = () => {
        if (!active.current || !project || ws.p.config?.projectId !== project)
          throw Error("Reconnect this project before opening team work.");
      };
      ensure();
      const target =
        choice === "local" ? info?.local || local?.head : info?.target;
      if (!target) throw Error("Check the version again.");
      let path = info ? info.path : local?.path,
        thread = row.thread,
        branch = name;
      const p = ws.p;
      if (choice === "copy") {
        if (thread && ws.waitingForMedia(thread))
          throw Error(
            "Retry missing attachments in Team sync before copying this chat.",
          );
        if (partial.current?.target !== target) {
          const status = await git<Repo>(root, "status");
          ensure();
          branch = slug(
            name + "-review",
            status.branches.map((b) => b.name),
          );
          const dest = await git(root, "worktree", {
            name: branch,
            base: target,
          });
          partial.current = { branch, path: dest.path, target };
        }
        ({ branch, path } = partial.current);
      } else if (!path) {
        if (!info) throw Error("Check this workspace again.");
        path = (
          await git(root, "worktree", {
            name,
            existing: hasLocal,
            base: info.remote + "/" + name,
            expected: choice === "local" ? undefined : info.local || target,
          })
        ).path;
      }
      if (!path) throw Error("Could not locate this workspace.");
      ensure();
      if (choice === "update" && info) {
        if (ws.jobs.has(path))
          throw Error(
            "Wait for the running agent before updating this workspace.",
          );
        await git(path, "advanceShared", {
          name,
          target,
          local: info.local,
          remote: info.remote,
        });
      }
      const actual = await git<Repo>(path, "status");
      ensure();
      if (
        actual.branch !== branch ||
        (choice !== "local" && actual.head !== target)
      )
        throw Error("This workspace changed. Check again before opening it.");
      if (choice === "copy" && partial.current?.chat) {
        thread = partial.current.chat;
      } else if (choice === "copy" && thread) {
        const rows = p.messages.filter(
          (m) =>
            m.thread === thread &&
            m.branch === name &&
            m.sharedProject === project,
        );
        const c = addChat(p, branch);
        c.title = p.chats.find((x) => x.id === thread)?.title || row.title;
        for (const row of copyMessages(rows, c.id, branch))
          p.messages.push(row);
        thread = c.id;
        partial.current!.chat = thread;
      }
      if (choice === "copy" && thread) await ws.flush(true);
      ensure();
      await open(path, thread);
    } catch (e) {
      fail(
        (choice === "copy" && partial.current
          ? "Created " +
            partial.current.branch +
            ". Retry to continue in that copy. "
          : "") + String(e),
      );
    } finally {
      wait("");
    }
  }
  return (
    <div className="sharedRevision">
      <div className="row">
        <button disabled={busy} onClick={back}>
          Cancel
        </button>
        <GitBranch />
        <strong className="grow">{name}</strong>
        <button
          disabled={busy || (!error && !info)}
          onClick={() => retry(attempt + 1)}
        >
          <RefreshCw />
          Check again
        </button>
      </div>
      {!info && !error && (
        <p role="status">Checking your workspace and the latest push...</p>
      )}
      {info && (
        <>
          <div className="revisionCompare">
            <div>
              <small>This computer</small>
              <strong>
                {info.local ? short(info.local) : "No local branch"}
              </strong>
              <span>{info.localSummary}</span>
              {info.dirty && <small>Local edits or pending operation</small>}
            </div>
            <div>
              <small>
                {expected
                  ? "Shared revision"
                  : live
                    ? "Latest push"
                    : "Last downloaded"}
              </small>
              <strong>
                {info.target ? short(info.target) : "Unavailable"}
              </strong>
              <span>{info.summary}</span>
            </div>
          </div>
          {info.source === "unconfigured" && (
            <p>Add a Git remote in Project setup to download shared work.</p>
          )}
          {info.source === "offline" && (
            <p>
              Cannot reach {info.remote}. Reconnect to verify the latest push.
              {info.target ? " You can still review the saved version." : ""}
            </p>
          )}
          {info.source === "missing" && (
            <p>
              No branch found on {info.remote}. It may have been deleted or
              never pushed. Ask your teammate to push it again.
            </p>
          )}
          {info.source in issues && (
            <p role="alert">{issues[info.source as keyof typeof issues]}</p>
          )}
          {info.missing && (
            <p>
              Local folder unavailable. Reconnect its drive or open a separate
              copy.
            </p>
          )}
          {live &&
            reports
              ?.filter((r) => r.head !== info.pushed)
              .map((r) => (
                <p key={r.device}>
                  {r.nickname} last shared {short(r.head)}. It differs from the
                  latest push. Check for unpushed changes.
                </p>
              ))}
          {expected && !info.target && (
            <p>
              Revision {short(expected)} is missing from this branch's history.
              Ask your teammate to push it or share a new revision.
            </p>
          )}
          {expected && live && expected !== info.pushed && (
            <p>
              The latest push is {short(info.pushed!)}. This handoff stays at{" "}
              {short(expected)}.
            </p>
          )}
          {same && !info.dirty && <p>Your local copy matches this version.</p>}
          {info.dirty && !info.missing && (
            <p>
              Keep your edits here.{" "}
              {canCopy
                ? "Open a separate copy to see the shared version without your changes."
                : "Finish or save your work before updating."}
            </p>
          )}
          {!same && !info.dirty && info.target && hasLocal && (
            <p>
              {update
                ? "Bring in " +
                  info.count +
                  " new commit" +
                  (info.count === 1 ? "" : "s") +
                  ". Your existing commits stay in place."
                : info.relation === "ahead"
                  ? "Your version is ahead. A separate copy preserves your commits."
                  : info.relation === "different"
                    ? "Both versions have different commits. A separate copy keeps them apart."
                    : "Use a separate copy to keep your current version."}
            </p>
          )}
          {canCopy && row.thread && (
            <small>
              A separate copy includes a snapshot of the shared chat.
            </small>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {running && <p role="status">{running}</p>}
      <div className="row wrap">
        {get && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => apply("get")}
          >
            <ArrowDownToLine />
            Get workspace
          </button>
        )}
        {update && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => apply("update")}
          >
            <ArrowDownToLine />
            Update and open
          </button>
        )}
        {canCopy && (
          <button
            className={update ? "outline" : "primary"}
            disabled={busy}
            onClick={() => apply("copy")}
          >
            <Copy />
            {partial.current?.target === info?.target
              ? "Resume separate copy"
              : "Open separate copy"}
          </button>
        )}
        {hasLocal && (
          <button
            className={same && !info?.dirty ? "primary" : "outline"}
            disabled={busy}
            onClick={() => apply("local")}
          >
            {localTitle}
          </button>
        )}
      </div>
    </div>
  );
}
