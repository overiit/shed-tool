import { GitBranch } from "lucide-react";
import type { ReactNode } from "react";
import { git, primaryBranch, slug, type Repo, type Tree } from "./native";
import { providers, newChat, type Entry, type Chat } from "./state";
import type { IdeaDraft } from "./idea-review";
import type { Attachment } from "./media";
import { localFile, taskAttachment } from "./files";
import { confirmAction } from "./confirm";

export async function prepareWorkspaceDraft(
  chat: Chat,
  branch: string,
  replace: boolean,
  active: () => boolean,
  notify: (text: string) => void,
  {
    source,
    attachments = [],
    prompt = "",
    setup = false,
    idea,
  }: {
    source?: Entry;
    attachments?: Attachment[];
    prompt?: string;
    setup?: boolean;
    idea?: IdeaDraft;
  },
) {
  const issue = () => {
    if (!active()) return "Workspace changed. Draft not opened.";
    if (idea && !idea.valid())
      return "The suggestion changed. Review it again.";
    if ((source?.attachments ?? attachments).some((a) => a.privateChat))
      return "Private chat files cannot start a shared workspace.";
    return "";
  };
  const problem = issue();
  if (problem) {
    notify(problem);
    return;
  }
  if (replace) {
    if (
      !(await confirmAction(
        "Replace the current workspace draft and its attachments?",
      ))
    )
      return;
    const changed = issue();
    if (changed) {
      notify(changed);
      return;
    }
  }
  const c = newChat(branch);
  c.readonly = setup || (chat.readonly && !chat.investigation);
  c.delegate = chat.delegate;
  c.agent = chat.agent;
  c.choices = { ...chat.choices };
  c.attachments = source
    ? [taskAttachment(source), ...source.attachments]
    : idea?.image
      ? [localFile(idea.image)]
      : attachments;
  c.draft = idea
    ? (c.readonly ? "Review this idea: " : "Implement this idea: ") + idea.text
    : prompt;
  return c;
}

export function workspaceSource(
  repo: Repo,
  manualBase: string,
  checking: "pending" | "failed" | null = null,
) {
  const home = repo.worktrees.find((t) => !t.bare && !t.prunable);
  const primary = repo.worktrees[0];
  const defaultBase = primary?.bare
    ? ""
    : primaryBranch(repo) || home?.head || "";
  const base = manualBase || defaultBase;
  const bases = new Set(
    [
      defaultBase,
      repo.branch || repo.head,
      ...repo.branches.map((b) => b.name),
    ].filter((b) => b || !defaultBase),
  );
  const missingBase = !bases.has(base);
  const needsBase = missingBase || !base || !!checking;
  const current = repo.branch || repo.head;
  const ref = repo.branches.find((b) => b.name === base);
  const head =
    ref?.head ||
    (base === current ? repo.head : base === home?.head ? home.head : "");
  const behind =
    base === repo.branch && repo.upstream && !ref?.remote ? repo.behind : 0;
  const remote = repo.remote || "origin";
  const cached =
    ref &&
    !ref.remote &&
    (base !== current || !repo.upstream) &&
    repo.branches.find((b) => b.remote && b.name === remote + "/" + base);
  const different = cached && cached.head !== head ? cached.name : "";
  return {
    base,
    defaultBase,
    bases,
    missingBase,
    needsBase,
    head,
    current,
    behind,
    different,
    remote: !!ref?.remote,
    checking,
  };
}
export function sourceChanged(repo: Repo, fresh: Repo, manualBase: string) {
  const before = workspaceSource(repo, manualBase);
  const after = workspaceSource(fresh, manualBase);
  const known = new Set(repo.changes.map((c) => c.path));
  return (
    after.needsBase ||
    before.base !== after.base ||
    before.head !== after.head ||
    before.behind !== after.behind ||
    before.different !== after.different ||
    before.current !== after.current ||
    repo.head !== fresh.head ||
    fresh.changes.some((c) => !known.has(c.path))
  );
}
export async function createWorkspace(
  repo: Repo,
  manualBase: string,
  name: string,
  active: () => boolean,
) {
  const fresh = await git<Repo>(repo.root, "status");
  if (!active() || sourceChanged(repo, fresh, manualBase)) return;
  const { head } = workspaceSource(fresh, manualBase);
  return git<Tree>(repo.root, "worktree", {
    name,
    base: head && !/^0+$/.test(head) ? head : manualBase || undefined,
  });
}
export function workspaceTitle(work: Chat) {
  return (
    work.attachments.find((a) => a.task)?.task?.title ||
    work.attachments[0]?.prompt?.title ||
    work.draft
      .trim()
      .split(/[.?!\n]/)[0]
      .split(/\s+/)
      .slice(0, 8)
      .join(" ")
      .slice(0, 60) ||
    work.attachments[0]?.name ||
    "New workspace"
  );
}
type SourceProps = {
  repo: Repo;
  source: ReturnType<typeof workspaceSource>;
  review: () => void;
};
export function WorkspaceSource({
  source,
  repo,
  attached,
  review,
}: SourceProps & { attached: boolean }) {
  const {
    base,
    defaultBase,
    missingBase,
    needsBase,
    head,
    current,
    behind,
    different,
    remote,
    checking,
  } = source;
  const count = repo.changes.length;
  const differentHead = base !== current && head !== repo.head && !!head;
  const origin = repo.branch || repo.head.slice(0, 8) || "this workspace";
  const empty = !head || /^0+$/.test(head);
  return (
    <div className="workspaceSource" aria-live="polite">
      {checking ? (
        <p role="status">
          {checking === "pending"
            ? "Checking local changes..."
            : "Choose Retry Git to check your files before starting."}
        </p>
      ) : needsBase ? (
        <p role="alert">
          {missingBase
            ? "The selected base " + base + " is unavailable."
            : "This repository has no primary checkout."}{" "}
          Choose a branch in Advanced.
        </p>
      ) : (
        <>
          <div className="sourceVersion">
            <span>Starts from</span>
            <strong title={base}>
              {base === head ? "Detached commit" : base}
            </strong>
            {!empty && <code title={head}>{head.slice(0, 8)}</code>}
            <span>
              {base === defaultBase
                ? "Primary"
                : remote
                  ? "Last fetched version"
                  : "Custom"}
            </span>
            {!empty &&
              !behind &&
              !different &&
              (repo.remote || remote || repo.upstream) && (
                <span>
                  {remote
                    ? "No automatic fetch"
                    : "Local version, no automatic pull"}
                </span>
              )}
          </div>
          {empty ? (
            <p className="sourceWarning">
              No commits yet. The new workspace starts without project files.
            </p>
          ) : behind > 0 ? (
            <p className="sourceWarning">
              The last check found {behind}{" "}
              {behind === 1 ? "commit" : "commits"} missing from {base}. Pull
              first to include {behind === 1 ? "it" : "them"}.
            </p>
          ) : different ? (
            <p className="sourceWarning">
              The last known version of {different} differs. Only the local
              commit is used.
            </p>
          ) : null}
          {differentHead && !empty && !count && (
            <p>Any commits only on {origin} stay there.</p>
          )}
          {count > 0 && (
            <p className="sourceWarning">
              {count} uncommitted {count === 1 ? "change" : "changes"}
              {differentHead && !empty
                ? " and any commits only on " + origin + " stay there."
                : (count === 1 ? " stays" : " stay") +
                  " in " +
                  origin +
                  "."}{" "}
              {repo.branch && (
                <>
                  {base !== current
                    ? "Commit and choose that branch"
                    : "Commit first"}{" "}
                  to include {count === 1 ? "the edit" : "the edits"}.{" "}
                </>
              )}
              <button type="button" onClick={review}>
                Review changes
              </button>
            </p>
          )}
          {attached && (
            <p>Attachments go to chat without replacing project files.</p>
          )}
        </>
      )}
    </div>
  );
}
export function WorkspaceStart({
  repo,
  source,
  review,
  children,
  work,
  setBase,
  named,
  setNamed,
  creating,
  create,
}: SourceProps & {
  children: ReactNode;
  work: Chat;
  setBase: (name: string) => void;
  named: boolean;
  setNamed: (value: boolean) => void;
  creating: boolean;
  create: (empty?: boolean) => void;
}) {
  const { base, bases, missingBase, needsBase, defaultBase } = source;
  return (
    <div className="startScroll newTreePage">
      <section>
        <div className="row">
          <GitBranch />
          New workspace
          <span role="status">{creating ? "Creating..." : ""}</span>
        </div>
        <h1>What would you like to work on?</h1>
        <div className="kickoff" inert={creating}>
          <WorkspaceSource
            source={source}
            repo={repo}
            attached={work.attachments.length > 0}
            review={review}
          />
          {children}
          <details className="workspaceAdvanced">
            <summary>Advanced</summary>
            <div className="row branchPath">
              Start from
              <select
                disabled={creating}
                aria-label="Start from"
                value={base}
                onChange={(e) =>
                  setBase(e.target.value === defaultBase ? "" : e.target.value)
                }
              >
                {missingBase && (
                  <option disabled value={base}>
                    {base} (unavailable)
                  </option>
                )}
                {Array.from(bases).map((b) => (
                  <option key={b} value={b}>
                    {b || "Choose a branch"}
                    {b && b === defaultBase ? " (primary)" : ""}
                  </option>
                ))}
              </select>
              <small>
                {named
                  ? "Named by " + providers[work.agent]
                  : slug(
                      workspaceTitle(work),
                      repo.branches.map((b) => b.name),
                    )}
              </small>
            </div>
            <label className="row">
              <input
                type="checkbox"
                checked={named}
                onChange={(e) => setNamed(e.target.checked)}
              />
              Name with {providers[work.agent]} using prompt text
            </label>
          </details>
          <div className="row wrap">
            <button
              className="primary"
              disabled={
                creating ||
                needsBase ||
                (!work.draft.trim() && !work.attachments.length)
              }
              onClick={() => create()}
            >
              Start in new workspace
            </button>
            <button
              className="outline"
              disabled={creating || needsBase}
              onClick={() => create(true)}
            >
              Create empty workspace
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
