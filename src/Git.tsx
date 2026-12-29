import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronRight,
  CircleAlert,
  Files,
  Copy,
  FileCode,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  History,
  Layers,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Pop } from "./controls";
import { Modal, Resize } from "./ui";
import {
  call,
  git,
  leaf,
  primaryBranch as primary,
  type Repo,
  type Commit,
} from "./native";
import { githubLinks, pullDraft, type PullSummary } from "./github";
import { searchPath } from "./search";

type Props = {
  workspaceTitle?: string;
  activeRoots?: string[];
  running?: boolean;
  focusCommit?: string;
  repo: Repo;
  page: string;
  refresh: () => void;
  navigate: (page: string) => void;
  notify: (message: string) => void;
  review: (path: string, rev?: string) => void;
  openWorkspace: (path: string) => void;
  closeWorkspace: (tree: Repo["worktrees"][number]) => void;
};
type Change = Repo["changes"][number];
type PullRequest = {
  number: number;
  title: string;
  headRefName: string;
  baseRefName: string;
  isDraft: boolean;
  isCrossRepository: boolean;
};
type Preview = { text: string; conflicts: string[]; paths: string[] };
const actions = {
  commit: "Commit",
  fetch: "Fetch",
  pull: "Pull",
  push: "Push",
  branch: "New branch",
  worktree: "Open in a new workspace",
  pruneWorkspace: "Forget missing workspace",
  deleteBranch: "Delete local branch",
  switchBranch: "Switch branch here",
  merge: "Preview merge",
  rebase: "Rebase",
  cherryPick: "Cherry-pick",
  resolve: "Resolve conflict",
  continue: "Continue",
  abort: "Abort",
  stash: "Stash changes",
  stashApply: "Apply stash",
  lfsPull: "Download LFS files",
  lfsTrack: "Track with LFS",
  createPr: "Create PR",
  mergePr: "Merge PR",
  checkpoint: "Save checkpoint",
  restore: "Restore checkpoint",
};
type Operation = keyof typeof actions;
type Intent = {
  op: Operation;
  rev?: string;
  paths?: string[];
  id?: string;
  path?: string;
  side?: string;
  existing?: boolean;
  name?: string;
};
type Begin = (intent: Intent) => void;
const conflict = (change: Change) =>
  change.index === "U" ||
  change.work === "U" ||
  ["AA", "DD"].includes(change.index + change.work);
const stamp = (time: number) =>
  new Date(time * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

function useQuery<T>(
  root: string,
  op: string,
  args: object,
  version?: Repo | string,
) {
  const raw = JSON.stringify(args);
  const key = [root, op, raw, typeof version === "string" ? version : ""].join(
    "\0",
  );
  const [result, set] = useState<{ key: string; value?: T; error?: string }>();
  useEffect(() => {
    if (!op) return;
    let live = true;
    git<T>(root, op, JSON.parse(raw)).then(
      (value) => {
        if (live) set({ key, value });
      },
      (reason) => {
        if (live) set({ key, error: String(reason) });
      },
    );
    return () => {
      live = false;
    };
  }, [root, op, raw, key, version]);
  return result?.key === key ? result : { key };
}

function publishedBranch(r: Repo) {
  return r.upstream.startsWith(r.remote + "/")
    ? r.upstream.slice(r.remote.length + 1)
    : r.branch;
}

function useGithub(r: Repo, branch = publishedBranch(r), remote = r.remote) {
  const project = useQuery<string>(r.root, remote ? "github" : "", {
    remote,
  }).value;
  return project ? githubLinks(project, branch) : undefined;
}

function web(root: string, url: string) {
  return call("assets", root, "web", { path: url });
}

function WebLink({
  root,
  url,
  label,
  notify,
}: {
  root: string;
  url: string;
  label: string;
  notify: Props["notify"];
}) {
  return (
    <button
      type="button"
      title={label}
      onClick={() => web(root, url).catch((error) => notify(String(error)))}
    >
      <ExternalLink />
      {label}
    </button>
  );
}

function useCommands(
  props: Props,
  success?: (op: Operation, pr?: PullRequest) => void,
) {
  const [intent, begin] = useState<Intent>();
  return {
    begin: (action: Intent) =>
      props.running
        ? props.notify(
            "Wait for the agent to finish or stop it before changing Git state.",
          )
        : begin(action),
    dialog: intent && (
      <OperationDialog
        {...props}
        intent={intent}
        success={success}
        close={() => begin(undefined)}
      />
    ),
  };
}

function FileSearch({
  query,
  set,
}: {
  query: string;
  set: (q: string) => void;
}) {
  return (
    <label className="row searchWell">
      <Search />
      <input
        placeholder="Filter files, ext:gd, -path:test"
        aria-label="Filter files"
        value={query}
        onChange={(e) => set(e.target.value)}
      />
      {query && (
        <button type="button" title="Clear filter" onClick={() => set("")}>
          <X />
        </button>
      )}
    </label>
  );
}

function OperationDialog({
  workspaceTitle,
  activeRoots = [],
  running,
  repo: r,
  notify,
  refresh,
  openWorkspace,
  intent,
  close,
  navigate,
  success,
}: Props & {
  intent: Intent;
  close: () => void;
  success?: (op: Operation, pr?: PullRequest) => void;
}) {
  const { op } = intent;
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [editedTitle, setMessage] = useState<string>(),
    [editedBody, setBody] = useState<string>();
  const [name, setName] = useState(intent.name || ""),
    [query, setQuery] = useState("");
  const [paths, select] = useState(
    intent.paths ?? r.changes.map((c) => c.path),
  );
  const [rev, setRev] = useState(
    intent.rev ??
      (op === "branch" || primary(r) === r.branch ? "" : primary(r)),
  );
  const [id, setId] = useState(intent.id || "");
  const preview = useQuery<Preview>(
    r.root,
    op === "merge" && rev ? "mergePreview" : "",
    { rev },
    r.head,
  );
  const head = publishedBranch(r);
  const [toParent, targetParent] = useState(false);
  const isPull = op === "createPr" || op === "mergePr";
  const github = useQuery<string | null>(r.root, isPull ? "github" : "", {
    remote: r.remote,
  });
  const parent = useQuery<string | null>(
    r.root,
    isPull &&
      r.remote !== "upstream" &&
      r.branches.some((b) => b.remote && b.name.startsWith("upstream/"))
      ? "github"
      : "",
    { remote: "upstream" },
  );
  const fork = github.value && parent.value && parent.value !== github.value;
  const cross = fork && toParent;
  const remote = cross ? "upstream" : r.remote;
  const project = cross ? parent.value : github.value;
  const pulls = useQuery<PullRequest[]>(
    r.root,
    op === "mergePr" || op === "createPr" ? "prList" : "",
    {
      remote,
      branch: intent.id || op === "createPr" ? head : undefined,
    },
  );
  const links =
    project && github.value
      ? githubLinks(project, head, github.value)
      : undefined;
  const draft = useQuery<PullSummary>(
    r.root,
    op === "createPr" && rev ? "prDraft" : "",
    { base: rev, remote },
    r.head,
  );
  const defaults =
    op === "createPr"
      ? pullDraft(r.branch, workspaceTitle, draft.value)
      : { title: "", body: "" };
  const message = editedTitle ?? defaults.title;
  const body = editedBody ?? defaults.body;
  const browser = op === "createPr" && links && !!pulls.error;
  const createUrl = links?.create(rev, message, body);
  const longDraft = !!createUrl && createUrl.length > 2000;
  const selectedPr = pulls.value?.find((p) => String(p.number) === id);
  const cleanup = ["pruneWorkspace", "deleteBranch"].includes(op);
  const maintenance = cleanup || op === "switchBranch";
  const fields = {
    rev,
    remote,
    branch: head,
    headOwner: cross ? github.value?.split("/")[0] : undefined,
    message,
    paths,
    id,
    path: intent.path,
    side: intent.side,
    name,
    existing: intent.existing,
    unique:
      op === "branch" ||
      (op === "worktree" && !intent.existing && !intent.name),
    base: rev || undefined,
    pattern: message,
    title: message,
    body,
  };
  const args =
    op === "restore"
      ? { id, paths: intent.paths, onto: r.head }
      : maintenance
        ? {
            name,
            rev,
            path: intent.path,
            activeRoots,
            confirmed: true,
            from: r.branch,
          }
        : fields;
  const blocked =
    busy ||
    running ||
    (cleanup && message !== name) ||
    (op === "commit"
      ? !message.trim() || !paths.length
      : op === "merge"
        ? !preview.value
        : op === "mergePr"
          ? !selectedPr || selectedPr.isDraft
          : op === "branch" || op === "worktree"
            ? !name.trim()
            : op === "createPr"
              ? !message.trim() ||
                !rev ||
                (!pulls.error && !pulls.value) ||
                (!!pulls.error &&
                  github.value === undefined &&
                  !github.error) ||
                (!draft.value && !draft.error)
              : op === "lfsTrack"
                ? !message.trim()
                : op === "stashApply"
                  ? !id
                  : op === "rebase"
                    ? !rev
                    : false);
  const heading = actions[op];
  const button =
    op === "merge"
      ? preview.value?.conflicts.length
        ? "Start merge with conflicts"
        : "Merge into " + r.branch
      : op === "commit"
        ? "Commit " +
          paths.length +
          " " +
          (paths.length === 1 ? "file" : "files")
        : heading;
  const home = r.worktrees.find((tree) => !tree.bare && !tree.prunable);
  const defaultBranch = primary(r);
  const branches = r.branches.filter(
    (b) => b.name !== r.branch && (op !== "branch" || b.name !== defaultBranch),
  );
  const filtered = r.changes.filter((c) => searchPath(c.path, query));
  async function execute() {
    if (blocked) return;
    fail("");
    wait(true);
    try {
      if (browser && createUrl) {
        if (longDraft) await navigator.clipboard.writeText(body);
        await web(
          r.root,
          longDraft ? links.create(rev, message, "") : createUrl,
        );
        notify("Finish creating the pull request on GitHub.");
        return;
      }
      const result = await git<{ text?: string; path?: string }>(
        r.root,
        op,
        args,
      );
      success?.(op, selectedPr);
      close();
      notify(result.text?.trim().slice(0, 200) || heading + " complete");
      if (result.path) openWorkspace(result.path);
      else if (op === "resolve" || op === "restore") navigate("Changes");
    } catch (reason) {
      fail(String(reason));
    } finally {
      wait(false);
      refresh();
    }
  }
  return createPortal(
    <Modal title={heading} locked={busy} close={close}>
      <form
        className="scDialog"
        onSubmit={(e) => {
          e.preventDefault();
          void execute();
        }}
      >
        <div className="scContext row">
          <GitBranch />
          {r.branch || r.head.slice(0, 10) || "New repository"}
          {r.remote && <small>{r.remote}</small>}
        </div>
        {cleanup && (
          <>
            <strong>{name}</strong>
            {intent.path && <code className="scPath">{intent.path}</code>}
            <p>
              {op === "deleteBranch"
                ? "Only merged branches without an open workspace can be deleted. Remote branches are kept."
                : "Remove Git metadata for this missing folder. If it is on a disconnected drive, reconnect the drive instead. The branch and checkpoints will be kept."}
            </p>
            <label>
              Type {name} to confirm
              <input
                value={message}
                autoComplete="off"
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
          </>
        )}
        {op === "switchBranch" && (
          <p>
            Replace this checkout of {r.branch} with {name}. Both branches will
            still exist. Save your changes and close terminal sessions first.
          </p>
        )}
        {op === "commit" && (
          <>
            <textarea
              autoFocus
              value={message}
              placeholder="Summarize your changes"
              aria-label="Commit message"
              onChange={(e) => setMessage(e.target.value)}
            />
            <p>
              Commit the current contents of selected files. Other staged files
              stay staged.
            </p>
            <FileSearch query={query} set={setQuery} />
            <div className="row">
              <button
                type="button"
                onClick={() =>
                  select([
                    ...new Set([...paths, ...filtered.map((c) => c.path)]),
                  ])
                }
              >
                Select visible
              </button>
              <button type="button" onClick={() => select([])}>
                Clear all
              </button>
            </div>
            <div className="scChoices">
              {filtered.map(({ path }) => (
                <label key={path}>
                  <input
                    type="checkbox"
                    checked={paths.includes(path)}
                    onChange={(e) =>
                      select(
                        e.target.checked
                          ? [...paths, path]
                          : paths.filter((p) => p !== path),
                      )
                    }
                  />
                  {path}
                </label>
              ))}
            </div>
          </>
        )}
        {(op === "branch" || op === "worktree") && (
          <label>
            Branch name
            <input
              autoFocus
              disabled={intent.existing}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
        {fields.unique && (
          <small>If this name is taken, Shed adds -2, -3 and so on.</small>
        )}
        {op === "worktree" && (
          <p>
            {intent.existing ? "Check out " + name : "Start from " + rev} in a
            separate folder next to the primary workspace.
          </p>
        )}
        {fork && (
          <label>
            Target repository
            <select
              value={remote}
              onChange={(e) => {
                targetParent(e.target.value === "upstream");
                setId("");
              }}
            >
              <option value={r.remote}>{github.value}</option>
              <option value="upstream">{parent.value}</option>
            </select>
          </label>
        )}
        {(op === "merge" ||
          op === "rebase" ||
          op === "branch" ||
          op === "createPr") && (
          <label>
            {op === "merge"
              ? "Merge this branch into " + r.branch
              : op === "branch"
                ? "Start from"
                : op === "rebase"
                  ? "Replay commits on"
                  : "Target branch"}
            <select value={rev} onChange={(e) => setRev(e.target.value)}>
              {op === "branch" ? (
                <>
                  <option value="">
                    Primary branch (
                    {defaultBranch || home?.head.slice(0, 8) || "unavailable"})
                  </option>
                  <option value="HEAD">Current revision</option>
                </>
              ) : (
                <option value="">Choose a branch</option>
              )}
              {branches
                .filter((b) => op !== "createPr" || !b.remote)
                .map((b) => (
                  <option key={String(b.remote) + b.name}>{b.name}</option>
                ))}
            </select>
          </label>
        )}
        {op === "merge" &&
          rev &&
          (preview.value ? (
            <>
              <p>
                {preview.value.paths.length} affected{" "}
                {preview.value.paths.length === 1 ? "file" : "files"}. The
                preview compares committed revisions and excludes unsaved edits.
              </p>
              <pre>{preview.value.text || "No file differences."}</pre>
              {!!preview.value.conflicts.length && (
                <div className="scError">
                  Resolve these after starting the merge:{" "}
                  {preview.value.conflicts.join(", ")}
                </div>
              )}
            </>
          ) : (
            <p>{preview.error || "Checking for conflicts..."}</p>
          ))}
        {op === "rebase" && (
          <p>
            Rewrites the history of this branch. Avoid rebasing commits that
            others have already based work on.
          </p>
        )}
        {op === "cherryPick" && (
          <p>
            Apply commit {rev.slice(0, 12)} to {r.branch} and record a new
            commit.
          </p>
        )}
        {op === "fetch" && (
          <p>
            Refresh remote branch information, including removal of stale remote
            references. Working files stay in place.
          </p>
        )}
        {op === "pull" && (
          <p>
            Fetch and fast-forward to {r.upstream}. If the branches have
            diverged, review them before merging.
          </p>
        )}
        {op === "push" && (
          <p>
            Publish committed changes to {r.remote}/{r.branch} and track that
            branch. Uncommitted files stay local.
          </p>
        )}
        {op === "createPr" && (
          <>
            <label>
              Pull request title
              <input
                autoFocus
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
            <label>
              Description
              <textarea
                rows={7}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>
            {browser && longDraft && (
              <p>
                The description is too long for a link. Continuing will copy it
                to your clipboard. Paste it on GitHub.
              </p>
            )}
            {draft.error && (
              <p role="status">
                Could not compare commits. You can still edit the description.
              </p>
            )}
            {browser ? (
              <p>
                Review and submit this draft in your browser. For in-app
                submission, install GitHub CLI and sign in with gh auth login.
              </p>
            ) : (
              <p>{pulls.error || "Uses GitHub CLI and your local sign-in."}</p>
            )}
            <div className="row wrap">
              {links && (
                <WebLink
                  root={r.root}
                  url={links.branch}
                  label="View branch"
                  notify={notify}
                />
              )}
              {links && (
                <WebLink
                  root={r.root}
                  url={links.pull(
                    pulls.value?.find(
                      (pr) => !pr.isCrossRepository && pr.baseRefName === rev,
                    )?.number,
                  )}
                  label="View pull requests"
                  notify={notify}
                />
              )}
              {!browser && !longDraft && createUrl && rev && (
                <WebLink
                  root={r.root}
                  url={createUrl}
                  label="Draft on GitHub"
                  notify={notify}
                />
              )}
              {browser && (
                <WebLink
                  root={r.root}
                  url="https://cli.github.com/"
                  label="Get GitHub CLI"
                  notify={notify}
                />
              )}
            </div>
          </>
        )}
        {op === "mergePr" && (
          <>
            <p>
              Merge a published pull request on GitHub. Pull the target branch
              afterward.
            </p>
            {links && (
              <WebLink
                root={r.root}
                url={selectedPr ? links.pull(selectedPr.number) : links.pulls}
                label={
                  selectedPr
                    ? "Open PR #" + selectedPr.number
                    : "Open pull requests on GitHub"
                }
                notify={notify}
              />
            )}
            {pulls.value ? (
              <div className="scChoices">
                {pulls.value.map((p) => (
                  <label key={p.number}>
                    <input
                      type="radio"
                      name="pr"
                      checked={String(p.number) === id}
                      disabled={p.isDraft}
                      onChange={() => setId(String(p.number))}
                    />
                    <span>
                      #{p.number} {p.title}
                      {p.isCrossRepository ? " (fork)" : ""}
                      {p.isDraft ? " (draft)" : ""}
                      <small>
                        {p.headRefName} into {p.baseRefName}
                      </small>
                    </span>
                  </label>
                ))}
                {!pulls.value.length && <p>No open pull requests.</p>}
              </div>
            ) : (
              <p>{pulls.error || "Checking GitHub..."}</p>
            )}
          </>
        )}
        {op === "resolve" && (
          <>
            <strong>{intent.path}</strong>
            <p>
              {intent.side === "manual"
                ? "Mark the current working file as resolved. Check that you have removed conflict markers first."
                : "Replace the working file with " +
                  (intent.side === "ours"
                    ? "our side (stage 2)"
                    : "their side (stage 3)") +
                  " and mark it resolved. This can remove the file if this side deleted it."}
            </p>
            {r.operation === "rebase" && (
              <p>
                During rebase, our side is the target branch. Their side is the
                commit being replayed.
              </p>
            )}
          </>
        )}
        {op === "abort" && (
          <p>
            Abort the current {r.operation} and discard conflict resolutions.
            Any unrelated edits made during the operation may be lost.
          </p>
        )}
        {op === "continue" && (
          <p>Continue the current {r.operation} with the staged resolutions.</p>
        )}
        {op === "stashApply" && (
          <label>
            Saved changes
            <select value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">Select a stash</option>
              {r.stashes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id}: {s.message}
                </option>
              ))}
            </select>
          </label>
        )}
        {op === "stash" && (
          <p>
            Save uncommitted changes, including untracked files, and return the
            workspace to its last commit.
          </p>
        )}
        {op === "checkpoint" && (
          <p>
            Keep a local copy of working files and staged changes. Ignored files
            are excluded.
          </p>
        )}
        {(op === "stash" || op === "checkpoint") && (
          <label>
            Label
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Optional description"
            />
          </label>
        )}
        {op === "restore" && (
          <p>
            Restore {intent.paths?.join(", ") || "the entire workspace"} to{" "}
            {r.checkpoints.find((c) => c.id === id)?.message || id}. Later edits
            to these files will be replaced, including untracked files. A safety
            checkpoint will be saved first. If the commit changed, this restores
            working files only. Your current commit and index will stay in
            place.
          </p>
        )}
        {op === "lfsPull" && (
          <p>
            Download large files referenced by this revision and check them out
            using Git LFS.
          </p>
        )}
        {op === "lfsTrack" && (
          <label>
            Pattern
            <input
              placeholder="*.glb"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <small>Review and commit .gitattributes afterward.</small>
          </label>
        )}
        {error && (
          <pre role="alert" className="scError">
            {error}
          </pre>
        )}
        <footer className="row">
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={blocked}>
            {busy ? "Working..." : browser ? "Continue on GitHub" : button}
          </button>
        </footer>
      </form>
    </Modal>,
    document.body,
  );
}

export function GitActions(props: Props) {
  const { repo: r, navigate } = props;
  const head = publishedBranch(r);
  const links = useGithub(r);
  const changed = !!r.changes.length;
  const blocked = !!r.operation || r.changes.some(conflict);
  const [prOpened, remember] = useState("");
  const ref = JSON.stringify([r.root, r.branch, r.head]);
  const mergedKey = "merged." + JSON.stringify([r.root, r.branch]);
  const { begin, dialog } = useCommands(props, (op, pr) => {
    if (op === "createPr") {
      localStorage.removeItem(mergedKey);
      remember(ref);
    }
    if (
      op === "mergePr" &&
      pr &&
      !pr.isCrossRepository &&
      pr.headRefName === head
    ) {
      localStorage.setItem(mergedKey, r.head);
      remember("merged:" + ref);
    }
  });
  const canRequest =
    !!r.branch &&
    !!r.upstream &&
    head !== primary(r) &&
    r.branch !== primary(r) &&
    !!r.remote &&
    !r.ahead &&
    !r.behind;
  const prs = useQuery<PullRequest[]>(
    r.root,
    canRequest && !changed && !blocked ? "prList" : "",
    { branch: head, remote: r.remote },
    r,
  );
  const published = prs.value?.find(
    (p) =>
      !p.isCrossRepository &&
      p.headRefName === head &&
      p.baseRefName === primary(r),
  );
  const rows = [
    { op: "commit", icon: GitCommitHorizontal, enabled: !blocked && changed },
    { op: "pull", icon: ArrowDownToLine, enabled: !blocked && !!r.upstream },
    {
      op: "push",
      icon: ArrowUpFromLine,
      enabled: !blocked && !!r.branch && !!r.remote && !!r.head,
    },
    { op: "createPr", icon: GitPullRequest, enabled: canRequest && !blocked },
    { op: "mergePr", icon: GitMerge, enabled: !!r.remote && !blocked },
    { op: "fetch", icon: RefreshCw, enabled: !!r.remote },
    { op: "merge", icon: GitMerge, enabled: !blocked && !!r.head },
    { op: "rebase", icon: GitBranch, enabled: !blocked && !!r.head },
    { op: "stash", icon: Archive, enabled: changed && !!r.head && !blocked },
    {
      op: "stashApply",
      icon: Archive,
      enabled: !!r.stashes.length && !blocked,
    },
    { op: "lfsTrack", icon: Layers, enabled: !blocked },
    { op: "lfsPull", icon: Layers, enabled: !blocked && !!r.remote },
  ] as const;
  const step = blocked
    ? undefined
    : changed
      ? rows[0]
      : r.behind
        ? rows[1]
        : (r.ahead || !r.upstream) && rows[2].enabled
          ? rows[2]
          : canRequest &&
              (published || localStorage.getItem(mergedKey) !== r.head) &&
              prOpened !== "merged:" + ref
            ? (prOpened === ref && !prs.value) || published
              ? rows[4]
              : rows[3]
            : rows[5];
  const current = step?.enabled ? step : undefined;
  function invoke(op: Operation) {
    begin({
      op,
      id: op === "mergePr" && published ? String(published.number) : undefined,
    });
  }
  return (
    <div className="launch row gitPair">
      <button
        title={!current && !blocked ? "Commit history" : undefined}
        className="outline"
        onClick={() =>
          current
            ? invoke(current.op)
            : navigate(blocked ? "Changes" : "Branches")
        }
      >
        {current ? (
          <>
            <current.icon />
            {actions[current.op]}
          </>
        ) : blocked ? (
          <>
            <CircleAlert />
            {r.changes.some(conflict) ? "Resolve" : "Continue"}
          </>
        ) : (
          <>
            <History />
            History
          </>
        )}
      </button>
      <Pop title="Git quick actions" label={null} cls="outline">
        {(close) => (
          <>
            <button
              onClick={() => {
                close();
                navigate("Branches");
              }}
            >
              <History />
              Commit history
            </button>
            {links && (
              <>
                <WebLink
                  root={r.root}
                  url={links.repo}
                  label="Open repository on GitHub"
                  notify={props.notify}
                />
                {r.branch && (
                  <WebLink
                    root={r.root}
                    url={links.branch}
                    label="Open branch on GitHub"
                    notify={props.notify}
                  />
                )}
                <WebLink
                  root={r.root}
                  url={
                    published
                      ? links.pull(published.number)
                      : canRequest
                        ? links.pull()
                        : links.pulls
                  }
                  label={
                    published
                      ? "Open PR #" + published.number
                      : "Open pull requests"
                  }
                  notify={props.notify}
                />
              </>
            )}
            {rows.map(({ op, icon: Icon, enabled }) => (
              <button
                key={op}
                disabled={!enabled}
                onClick={() => {
                  close();
                  invoke(op);
                }}
              >
                <Icon />
                {actions[op]}
              </button>
            ))}
            <button
              onClick={() => {
                close();
                navigate("Checkpoints");
              }}
            >
              <History />
              Checkpoints
            </button>
          </>
        )}
      </Pop>
      {dialog}
    </div>
  );
}

type ViewProps = Props & { begin: Begin; version: Repo };
type Patch = { text: string; binary: boolean };
const changeLabels: Record<string, string> = {
  A: "Added",
  D: "Deleted",
  M: "Edited",
  R: "Renamed",
  T: "Type",
  C: "Copied",
  "?": "New",
};

function PatchViewer({
  root,
  path,
  staged,
  rev,
  version,
}: {
  root: string;
  path: string;
  staged?: boolean;
  rev?: string;
  version: Repo;
}) {
  const result = useQuery<Patch>(
    root,
    path ? "diff" : "",
    { path, staged, rev },
    version,
  );
  if (!result.value) return <p>{result.error || "Reading changes..."}</p>;
  const { text, binary } = result.value;
  if (binary)
    return (
      <p>Binary file changed. Open Compare for a before and after preview.</p>
    );
  if (!text) return <p>No changes in this view.</p>;
  const lines = text.split("\n", 5001);
  return (
    <pre className="scPatch">
      {lines.slice(0, 5000).map((line, i) => (
        <span
          key={i}
          className={
            line.startsWith("+")
              ? "plus"
              : line.startsWith("-")
                ? "minus"
                : line.startsWith("@@")
                  ? "hunk"
                  : ""
          }
        >
          {line || " "}
        </span>
      ))}
      {lines.length > 5000 && (
        <span>Only the first 5,000 lines are displayed.</span>
      )}
    </pre>
  );
}

function Changes({ repo: r, review, begin, version }: ViewProps) {
  const [query, setQuery] = useState(""),
    [focus, setFocus] = useState(""),
    [mode, choose] = useState("All edits");
  const [exclude, setExclude] = useState<string[]>([]);
  const rows = r.changes.filter((c) => searchPath(c.path, query));
  const current =
    rows.find((c) => c.path === focus) || rows.find(conflict) || rows[0];
  const paths = r.changes
    .filter((c) => !exclude.includes(c.path))
    .map((c) => c.path);
  const anyConflict = r.changes.some(conflict);
  return (
    <>
      <section className="scList">
        <FileSearch query={query} set={setQuery} />
        {!!r.changes.length && (
          <div className="row">
            <label className="grow row">
              <input
                aria-label="Select all files"
                type="checkbox"
                checked={paths.length === r.changes.length}
                onChange={(e) =>
                  setExclude(
                    e.target.checked ? [] : r.changes.map((c) => c.path),
                  )
                }
              />
              {paths.length} selected
            </label>
            <button
              className="outline"
              disabled={!paths.length || !!r.operation || anyConflict}
              onClick={() => begin({ op: "commit", paths })}
            >
              <GitCommitHorizontal />
              Commit
            </button>
          </div>
        )}
        {!rows.length && (
          <p>{query ? "No matching files" : "No uncommitted changes"}</p>
        )}
        {rows.map((c) => {
          const label = conflict(c)
            ? "Conflict"
            : changeLabels[c.index] || changeLabels[c.work] || "Changed";
          return (
            <div
              key={c.path}
              className="scChange row"
              data-selected={current === c}
            >
              <input
                type="checkbox"
                aria-label={"Select " + c.path}
                checked={!exclude.includes(c.path)}
                onChange={(e) =>
                  setExclude(
                    e.target.checked
                      ? exclude.filter((p) => p !== c.path)
                      : [...exclude, c.path],
                  )
                }
              />
              <button
                className="grow"
                onClick={() => setFocus(c.path)}
                title={c.path}
              >
                <span className="grow">{c.path}</span>
                <small>{label}</small>
              </button>
            </div>
          );
        })}
      </section>
      <section className="scDetail">
        {current ? (
          <>
            <div className="row diffHeading">
              <FileCode />
              <div className="grow">
                <small>
                  {current.path.slice(0, -leaf(current.path).length) ||
                    r.branch ||
                    "Project root"}
                </small>
                <strong>{leaf(current.path)}</strong>
              </div>
              <small>
                {conflict(current)
                  ? "Conflict"
                  : changeLabels[current.index] ||
                    changeLabels[current.work] ||
                    "Changed"}
              </small>
              <button
                title="Copy file path"
                onClick={() => navigator.clipboard.writeText(current.path)}
              >
                <Copy />
              </button>
              <button onClick={() => review(current.path)} className="outline">
                <Files />
                Compare
              </button>
            </div>
            {current.oldPath && <small>Previously {current.oldPath}</small>}
            {conflict(current) ? (
              <>
                <p>
                  Review both versions. Choose a side or edit the file in your
                  editor and mark it resolved.
                </p>
                <div className="row">
                  {["ours", "theirs", "manual"].map((side, i) => (
                    <button
                      key={side}
                      className="outline"
                      onClick={() =>
                        begin({ op: "resolve", path: current.path, side })
                      }
                    >
                      {["Keep ours", "Take theirs", "Mark resolved"][i]}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="seg row">
                {["All edits", "Staged", "Unstaged"].map((tab) => (
                  <button
                    key={tab}
                    aria-pressed={mode === tab}
                    onClick={() => choose(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            )}
            <PatchViewer
              root={r.root}
              path={current.path}
              version={version}
              staged={
                mode === "All edits" || conflict(current)
                  ? undefined
                  : mode === "Staged"
              }
            />
          </>
        ) : (
          !query && (
            <div className="scEmpty">
              <Check />
              <h2>Up to date locally</h2>
              <p>
                {r.behind
                  ? r.behind + " newer commits are available."
                  : r.ahead
                    ? r.ahead + " local commits are ready to push."
                    : "Edits in this workspace will appear here."}
              </p>
            </div>
          )
        )}
      </section>
    </>
  );
}

function lanes(commits: Commit[]) {
  const pending: string[] = [];
  const x = (i: number) => 9 + i * 13;
  return commits.map((commit) => {
    const incoming = pending.includes(commit.id);
    const column = incoming
      ? pending.indexOf(commit.id)
      : pending.push(commit.id) - 1;
    const before = [...pending];
    pending.splice(column, 1);
    const next = commit.parents.filter((id) => !pending.includes(id));
    pending.splice(column, 0, ...next);
    const segments = before.flatMap((id, i) => {
      const targets = id === commit.id ? commit.parents : [id];
      return targets.map((parent) => ({
        from: i,
        to: pending.indexOf(parent),
      }));
    });
    const width = x(Math.max(before.length, pending.length));
    return (
      <svg
        className="scLanes"
        width={width}
        height="48"
        viewBox={"0 0 " + width + " 48"}
        aria-hidden
      >
        {incoming && (
          <path d={"M" + x(column) + " 0 V24"} stroke="var(--accent)" />
        )}
        {segments.map(({ from, to }, i) => (
          <path
            key={i}
            d={
              "M" +
              x(from) +
              (from === column ? " 24 C" : " 0 V24 C") +
              x(from) +
              " 36 " +
              x(to) +
              " 36 " +
              x(to) +
              " 48"
            }
            fill="none"
            stroke={from === column ? "var(--accent)" : "var(--hint)"}
          />
        ))}
        <circle cx={x(column)} cy="24" r="4" fill="var(--accent)" />
      </svg>
    );
  });
}

function Branches({
  notify,
  activeRoots = [],
  focusCommit,
  repo: r,
  begin,
  review,
  openWorkspace,
  closeWorkspace,
  version,
}: ViewProps) {
  const [selected, select] = useState(""),
    [hash, setHash] = useState(focusCommit || ""),
    [limit, more] = useState(focusCommit ? 500 : 75),
    [filter, search] = useState(""),
    [path, setPath] = useState("");
  const branch = r.branches.find((b) => b.name === selected);
  const history = useQuery<Commit[]>(
    r.root,
    "history",
    { all: !branch, rev: branch?.head, limit },
    version,
  );
  const loaded = history.value || [];
  const [query, match] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => match(filter.trim().toLowerCase()), 130);
    return () => clearTimeout(timer);
  }, [filter]);
  const commits = useMemo(
    () =>
      query
        ? loaded.filter((c) =>
            [c.message, c.author, c.refs, c.id]
              .join(" ")
              .toLowerCase()
              .includes(query),
          )
        : loaded,
    [loaded, query],
  );
  const graph = useMemo(() => (query ? [] : lanes(loaded)), [loaded, query]);
  useEffect(() => {
    if (focusCommit && commits.some((c) => c.id === focusCommit))
      document
        .getElementById("commit-" + focusCommit)
        ?.scrollIntoView({ block: "center" });
  }, [focusCommit, history.value]);
  const commit = commits.find((c) => c.id === hash) || commits[0];
  const changed = useQuery<string[]>(r.root, commit ? "changedPaths" : "", {
    rev: commit?.id,
  });
  const paths = changed.value || [];
  const current = paths.includes(path) ? path : paths[0];
  const target =
    branch &&
    (branch.remote
      ? branch.name.slice(branch.name.indexOf("/") + 1)
      : branch.name);
  const remote = branch?.remote ? branch.name.split("/")[0] : r.remote;
  const links = useGithub(
    r,
    target && target !== r.branch ? target : publishedBranch(r),
    remote,
  );
  const prs = useQuery<PullRequest[]>(
    r.root,
    links && target ? "prList" : "",
    { remote, branch: target },
    r.head,
  );
  const pr = prs.value?.find(
    (item) => !item.isCrossRepository && item.headRefName === target,
  );
  const tree = r.worktrees.find((t) => t.branch === target);
  const localExists = r.branches.some((b) => !b.remote && b.name === target);
  const secondary = r.worktrees[0]?.path !== r.root;
  const manageable =
    branch &&
    !branch.remote &&
    target &&
    target !== r.branch &&
    (!tree || tree !== r.worktrees[0]);
  return (
    <>
      <section className="scList">
        <div className="row">
          <strong className="grow">Branches</strong>
          <button
            className="outline"
            disabled={!r.head}
            onClick={() => begin({ op: "branch" })}
          >
            <GitBranch />
            New branch
          </button>
        </div>
        <button
          className="scRef"
          aria-pressed={!branch}
          onClick={() => {
            select("");
            setHash("");
          }}
        >
          <History />
          All commits
        </button>
        {r.branches.map((b) => (
          <button
            className="scRef"
            key={b.name + String(b.remote)}
            title={b.name}
            aria-pressed={branch === b}
            onClick={() => {
              select(b.name);
              setHash(b.head);
            }}
          >
            <GitBranch />
            <span className="grow">{b.name}</span>
            <small>
              {b.remote
                ? "Remote"
                : b.name === r.branch
                  ? "Here"
                  : b.head.slice(0, 7)}
            </small>
          </button>
        ))}
        {!!r.stashes.length && (
          <>
            <h3>Stashes</h3>
            {r.stashes.map((s) => (
              <button
                className="scRef"
                key={s.id}
                onClick={() => begin({ op: "stashApply", id: s.id })}
              >
                <Archive />
                <span className="grow">{s.message}</span>
                <small>Apply</small>
              </button>
            ))}
          </>
        )}
      </section>
      <section className="scDetail">
        <div className="row">
          <strong className="grow">{branch?.name || "Commit history"}</strong>
          {target && target !== r.branch && !tree?.prunable && (
            <button
              className="outline"
              onClick={() =>
                tree
                  ? openWorkspace(tree.path)
                  : begin({
                      op: "worktree",
                      existing: localExists,
                      name: target,
                      rev: branch?.name,
                    })
              }
            >
              {tree ? "Open workspace" : "Create workspace"}
            </button>
          )}
          {manageable && branch && (
            <Pop label="Manage" title="Manage local branch">
              {(dismiss) => {
                const action = (op: Operation) => {
                  dismiss();
                  begin({
                    op,
                    name: branch.name,
                    rev: branch.head,
                    path: tree?.path,
                  });
                };
                return tree ? (
                  <button
                    disabled={tree.locked || activeRoots.includes(tree.path)}
                    onClick={() => {
                      if (tree.prunable) action("pruneWorkspace");
                      else {
                        dismiss();
                        closeWorkspace(tree);
                      }
                    }}
                  >
                    {tree.locked
                      ? "Workspace locked"
                      : activeRoots.includes(tree.path)
                        ? "Workspace in use"
                        : tree.prunable
                          ? "Forget missing workspace"
                          : "Close workspace"}
                  </button>
                ) : (
                  <>
                    {secondary && (
                      <button
                        disabled={
                          !!r.operation ||
                          !!r.changes.length ||
                          activeRoots.includes(r.root)
                        }
                        onClick={() => action("switchBranch")}
                      >
                        Switch branch here
                      </button>
                    )}
                    <button
                      disabled={["main", "master"].includes(branch.name)}
                      onClick={() => action("deleteBranch")}
                    >
                      Delete local branch
                    </button>
                  </>
                );
              }}
            </Pop>
          )}
          {branch && branch.name !== r.branch && (
            <button
              className="outline"
              disabled={!!r.operation || !r.head}
              onClick={() => begin({ op: "merge", rev: branch.name })}
            >
              <GitMerge />
              Preview merge
            </button>
          )}
          {r.remote && (
            <button
              title="Refresh remote branches"
              onClick={() => begin({ op: "fetch" })}
            >
              <RefreshCw />
              Fetch
            </button>
          )}
        </div>
        {links && (
          <div className="row wrap">
            <WebLink
              root={r.root}
              url={links.repo}
              label="Repository on GitHub"
              notify={notify}
            />
            {(target || r.branch) && (
              <WebLink
                root={r.root}
                url={links.branch}
                label="View branch"
                notify={notify}
              />
            )}
            <WebLink
              root={r.root}
              url={target ? links.pull(pr?.number) : links.pulls}
              label={pr ? "Open PR #" + pr.number : "Pull requests"}
              notify={notify}
            />
          </div>
        )}
        {branch?.remote && localExists && (
          <p>
            A local branch already exists. Opening its workspace preserves local
            edits. Pull to update it.
          </p>
        )}
        <input
          type="search"
          aria-label="Filter commits"
          placeholder="Filter loaded commits by message, author, branch or hash"
          value={filter}
          onChange={(e) => search(e.target.value)}
        />
        <div className="scHistory">
          {commits.map((c, i) => (
            <button
              key={c.id}
              id={"commit-" + c.id}
              aria-pressed={c === commit}
              onClick={() => setHash(c.id)}
            >
              {query ? <GitCommitHorizontal /> : graph[i]}
              <span className="grow">
                {c.message}
                <small>
                  {c.author} / {stamp(c.time)}
                </small>
              </span>
              <small title={c.refs}>{c.refs || c.id.slice(0, 8)}</small>
            </button>
          ))}
          {loaded.length === limit && limit < 1000 && (
            <button onClick={() => more(Math.min(limit + 100, 1000))}>
              Older commits
            </button>
          )}
          {!commits.length && (
            <p>
              {history.error ||
                (history.value
                  ? query
                    ? "No matching commits in this history"
                    : "No commits yet"
                  : "Reading history...")}
            </p>
          )}
        </div>
        {commit && (
          <>
            <div className="row">
              <code>{commit.id.slice(0, 10)}</code>
              <strong className="grow">{commit.message}</strong>
              {links && (
                <WebLink
                  root={r.root}
                  url={links.commit(commit.id)}
                  label="View commit"
                  notify={notify}
                />
              )}
              <button
                className="outline"
                disabled={
                  commit.parents.length > 1 ||
                  commit.id === r.head ||
                  !!r.operation
                }
                onClick={() => begin({ op: "cherryPick", rev: commit.id })}
              >
                Cherry-pick
              </button>
            </div>
            {current ? (
              <>
                <div className="row">
                  <select
                    className="grow"
                    aria-label="Changed file"
                    value={current}
                    onChange={(e) => setPath(e.target.value)}
                  >
                    {paths.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                  <button
                    className="outline"
                    onClick={() => review(current, commit.id)}
                  >
                    Compare to current
                  </button>
                </div>
                <PatchViewer
                  root={r.root}
                  path={current}
                  rev={commit.id}
                  version={version}
                />
              </>
            ) : (
              <p>
                {changed.error ||
                  (changed.value ? "No changed files" : "Loading files...")}
              </p>
            )}
          </>
        )}
      </section>
    </>
  );
}

function Checkpoints({ repo: r, begin, review, version }: ViewProps) {
  const [id, select] = useState(""),
    [query, setQuery] = useState("");
  const active = r.checkpoints.find((c) => c.id === id) || r.checkpoints[0];
  const rev = active ? "refs/worktree/shed/" + active.id : "";
  const files = useQuery<string[]>(
    r.root,
    rev ? "changedPaths" : "",
    { rev, working: true },
    version,
  );
  return (
    <>
      <section className="scList">
        <button className="outline" onClick={() => begin({ op: "checkpoint" })}>
          Save checkpoint
        </button>
        {r.checkpoints.map((c) => (
          <button
            className="scRef"
            key={c.id}
            aria-pressed={active === c}
            onClick={() => select(c.id)}
          >
            <History />
            <span className="grow">
              {c.message || "Checkpoint"}
              <small>{stamp(c.time)}</small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </section>
      <section className="scDetail">
        {active ? (
          <>
            <strong>{active.message || "Checkpoint"}</strong>
            <small>{stamp(active.time)}</small>
            <p>
              Restore the whole workspace or a single file. Ignored files are
              excluded. On a newer commit, files return as unstaged changes.
              Conflict checkpoints require the same pending operation.
            </p>
            <div className="row">
              <button
                className="outline"
                onClick={() => begin({ op: "restore", id: active.id })}
              >
                Restore workspace
              </button>
              <FileSearch query={query} set={setQuery} />
            </div>
            {files.value
              ?.filter((p) => searchPath(p, query))
              .map((path) => (
                <div className="scRestore row" key={path}>
                  <span className="grow">{path}</span>
                  <button onClick={() => review(path, rev)}>Compare</button>
                  <button
                    className="outline"
                    onClick={() =>
                      begin({ op: "restore", id: active.id, paths: [path] })
                    }
                  >
                    Restore file
                  </button>
                </div>
              ))}
            {!files.value?.length && (
              <p>
                {files.error ||
                  (files.value
                    ? "No changes from this checkpoint"
                    : "Checking files...")}
              </p>
            )}
          </>
        ) : (
          <p>
            Save a checkpoint to preserve a local snapshot without committing.
            Automatic checkpoints appear here before agent edits.
          </p>
        )}
      </section>
    </>
  );
}

export function GitPage(props: Props) {
  const { page, repo: r, refresh } = props;
  const { begin, dialog } = useCommands(props);
  const [width, resize] = useState(300);
  const Screen =
    page === "Branches"
      ? Branches
      : page === "Checkpoints"
        ? Checkpoints
        : Changes;
  return (
    <section className="scRoot flexcol grow">
      <header className="row">
        <h2>{page}</h2>
        <GitBranch />
        <strong className="grow">{r.branch || "Detached HEAD"}</strong>
        <small>
          {r.upstream
            ? r.ahead + " ahead / " + r.behind + " behind"
            : r.remote
              ? "Not published"
              : "Local only"}
        </small>
        <button title="Refresh repository" onClick={() => refresh()}>
          <RefreshCw />
        </button>
      </header>
      {r.operation && (
        <div className="scPending row">
          <CircleAlert />
          <strong className="grow">Pending {r.operation}</strong>
          <button onClick={() => begin({ op: "abort" })}>Abort</button>
          <button
            className="outline"
            disabled={r.changes.some(conflict)}
            onClick={() => begin({ op: "continue" })}
          >
            Continue
          </button>
        </div>
      )}
      <div
        className="scColumns grow"
        style={{
          gridTemplateColumns: "min(" + width + "px,42%) 0 minmax(0,1fr)",
        }}
      >
        <Resize name="Git sidebar" size={width} set={resize} max={520} />
        <Screen key={r.root} {...props} begin={begin} version={r} />
      </div>
      {dialog}
    </section>
  );
}
