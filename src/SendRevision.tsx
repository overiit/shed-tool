import { useEffect, useRef, useState, type ReactNode } from "react";
import { useHistoryCheck } from "./HistoryCheck";
import { repositoryId } from "../sync/repository";
import { chooseAction } from "./confirm";
import { git, type Repo } from "./native";
import { changeLabels } from "./Git";
import { hasEditorDraft } from "./Editor";
import { entry, type Chat } from "./state";
import type { Workspace } from "./session";
import { visibleToTeam } from "./SharedWorkspaces";

type Scope = Pick<Repo, "changes" | "head" | "branch" | "remote"> & {
  address: string;
  stamp: string;
  link: boolean;
};
type Selection = {
  token: string;
  files: { path: string; oldPath?: string; size: number | null }[];
};
type Review = {
  state: "same" | "ahead" | "new" | "behind" | "different";
  target: string | null;
  commits: { id: string; title: string }[];
  files: string[];
  summary: string;
};
type Step = "files" | "save" | "check" | "publish" | "share";
const short = (sha: string) => sha.slice(0, 10);

function List<T>({
  rows,
  render,
}: {
  rows: T[];
  render: (row: T, i: number) => ReactNode;
}) {
  const [limit, more] = useState(60);
  return (
    <div className="sendList">
      {rows.slice(0, limit).map(render)}
      {limit < rows.length && (
        <button onClick={() => more(limit + 100)}>
          Show more ({rows.length - limit} remaining)
        </button>
      )}
    </div>
  );
}
function localEdits(files: Scope["changes"]) {
  if (!files.length) return null;
  return (
    <details>
      <summary>
        Staying local / {files.length} uncommitted{" "}
        {files.length === 1 ? "change" : "changes"}
      </summary>
      <List rows={files} render={(f, i) => <div key={i}>{f.path}</div>} />
    </details>
  );
}

type Props = {
  ws: Workspace;
  chat: Chat;
  root: string;
  branch: string;
  initialNote?: string;
  lock: (value: boolean) => void;
  refresh: () => void;
  done: () => void;
  changes: () => void;
  files: () => void;
  connect: () => void;
};

export function SendRevision(props: Props) {
  const ready = !!(props.ws.readyToCopy && props.ws.session);
  const [started, start] = useState(ready);
  useEffect(() => {
    if (ready) start(true);
  }, [ready]);
  if (!started && !ready)
    return (
      <>
        <section className="sendRevision">
          <p role="status">
            Connect to the team server and let sync finish before sending.
          </p>
        </section>
        <footer>
          <button onClick={props.connect}>Team sync</button>
        </footer>
      </>
    );
  return <RevisionReview {...props} />;
}
function RevisionReview({
  ws,
  chat,
  root,
  branch,
  initialNote,
  lock,
  refresh,
  done,
  changes,
  files,
  connect,
}: Props) {
  const source = useRef({
    root,
    branch,
    client: ws.client,
    project: ws.session && { ...ws.session.project },
    thread: chat.id,
  }).current;
  const [scope, setScope] = useState<Scope>();
  const [selection, setSelection] = useState<Selection>();
  const [review, setReview] = useState<Review>();
  const [step, go] = useState<Step>("files");
  const [paths, select] = useState(new Set<string>());
  const [message, edit] = useState("");
  const [note, setNote] = useState(initialNote || "");
  const [include, includeChat] = useState(false);
  const [busy, working] = useState("");
  const [upload, setUpload] = useState("");
  const [status, inform] = useState("");
  const [error, warn] = useState("");
  const [draft, setDraft] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(false);
  const project = source.project;
  const blocked = () => {
    if (!branch) return "Open a named workspace before sending.";
    if (chat.privateChat || ws.isPrivate(source.thread))
      return "Private chat. Switch to a team chat to send a revision.";
    if (!ws.readyToCopy || !ws.session || !project)
      return "Connect to the team server and let sync finish before sending.";
    if (
      source.root !== root ||
      source.thread !== chat.id ||
      chat.branch !== branch ||
      source.branch !== branch ||
      source.client !== ws.client ||
      project.id !== ws.session.project.id ||
      project.repo !== ws.session.project.repo ||
      project.id !== ws.p.config?.projectId
    )
      return "The workspace, chat or team changed. Close this window and start again.";
    if (ws.jobs.has(root))
      return "Wait for the agent to finish before sending.";
    return "";
  };
  const guard = useRef(blocked);
  guard.current = blocked;
  function validate(s: Scope) {
    if (
      project?.repo &&
      (!repositoryId(project.repo) ||
        repositoryId(project.repo) !== repositoryId(s.address))
    )
      throw Error(
        "The project on the team server uses a different Git repository. Review the project link in Team sync.",
      );
  }
  async function inspect() {
    const s = await git<Scope>(root, "sendInspect", { branch });
    validate(s);
    return s;
  }
  function load(s: Scope, skip = false) {
    setScope(s);
    setReview(undefined);
    setSelection(undefined);
    select(new Set());
    includeChat(false);
    go(s.changes.length && !skip ? "files" : "check");
  }
  async function perform(label: string, action: () => Promise<void>) {
    if (pending.current || !mounted.current) return;
    const problem = guard.current();
    if (problem) return warn(problem);
    warn("");
    pending.current = true;
    working(label);
    lock(true);
    try {
      const dirty = await hasEditorDraft(root);
      setDraft(dirty);
      if (dirty)
        throw Error(
          "Files has unsaved editor drafts. Save or discard them before sending the on-disk version.",
        );
      if (!mounted.current) return;
      const changed = guard.current();
      if (changed) throw Error(changed);
      await action();
    } catch (e) {
      if (mounted.current) warn(e instanceof Error ? e.message : String(e));
    } finally {
      pending.current = false;
      working("");
      lock(false);
    }
  }
  const issue = blocked();
  const opened = useRef(false);
  function restart() {
    void perform("Reading saved files...", async () => {
      load(await inspect());
      inform("");
    });
  }
  useEffect(() => {
    mounted.current = true;
    if (!issue && !opened.current) {
      opened.current = true;
      restart();
    }
    return () => {
      mounted.current = false;
    };
  }, [issue]);
  const messages = () =>
    ws.p.messages.filter((m) => m.thread === source.thread);
  const history = messages();
  const canInclude =
    history.length > 0 &&
    history.every((m) => visibleToTeam(m, ws) && m.state !== "working");
  const picked = Array.from(paths);
  const remaining = scope?.changes.filter((f) => !paths.has(f.path)) || [];
  const request = async <T,>(op: string, args: object = {}) =>
    git<T>(root, op, { branch, stamp: scope?.stamp, approved: true, ...args });
  const destination = scope?.address + " / " + branch;
  const reconnecting =
    !ws.readyToCopy &&
    !chat.privateChat &&
    ws.client === source.client &&
    chat.id === source.thread &&
    root === source.root &&
    branch === source.branch &&
    project?.id === ws.p.config?.projectId;
  const behind = review?.state === "behind";
  const diverged = review?.state === "different";
  const historyCheck = useHistoryCheck(root);
  async function checkGit(saved: Scope) {
    const problem = guard.current();
    if (problem || !mounted.current) throw Error(problem || "Closed");
    const remote = await historyCheck.run((id) =>
      request<Review>("sendReview", { id, stamp: saved.stamp }),
    );
    const s = await inspect();
    if (s.stamp !== saved.stamp)
      throw Error("The branch changed. Start again.");
    setScope(s);
    setReview(remote);
    go(remote.state === "same" ? "share" : "publish");
    inform("");
  }
  function check() {
    if (scope)
      void perform("Checking the Git server...", () => checkGit(scope));
  }
  function save(checkAfter: boolean) {
    if (!scope || !selection) return;
    const preflight = checkAfter && !!scope.head;
    void perform(
      preflight ? "Checking for newer commits..." : "Saving commit...",
      async () => {
        if (preflight) {
          const prior = await historyCheck.run((id) =>
            request<Pick<Review, "state">>("sendReview", { id, preflight: true }),
          );
          if (prior.state === "behind" || prior.state === "different")
            throw Error(
              "The team branch changed. Your edits are still here. Commit locally, then bring in the team changes from Branches before sending.",
            );
          const changed = guard.current();
          if (changed || !mounted.current) throw Error(changed || "Closed");
          if (await hasEditorDraft(root)) {
            setDraft(true);
            throw Error("Save your edits in Files before sending.");
          }
          working("Saving commit...");
        }
        const created = await request<string>("sendCommit", {
          paths: picked,
          message: message.trim(),
          token: selection.token,
        });
        refresh();
        edit("");
        inform("Saved locally. Nothing pushed yet.");
        const saved = await inspect();
        load(saved, true);
        if (!checkAfter) return;
        if (saved.head !== created || saved.branch !== scope.branch)
          throw Error(
            "The workspace moved after saving. Check your latest commit before sending.",
          );
        if (saved.address !== scope.address || saved.remote !== scope.remote)
          throw Error(
            "The Git destination changed. Review it before checking.",
          );
        working("Checking the Git server...");
        await checkGit(saved);
      },
    );
  }
  async function update(sendNote = false) {
    if (!scope || !review || !project || diverged || (sendNote && behind))
      return;
    const team = sendNote
      ? "\n\nThen share this revision with " +
        project.name +
        " in Team work." +
        (note.trim() ? "\nTest note: " + note.trim() : "")
      : "";
    const prompt = behind
      ? "Update this clean workspace to " +
        short(review.target!) +
        " from " +
        destination +
        "? This replaces the listed working files."
      : "Publish " +
        scope.head +
        " and its history to " +
        destination +
        "? Everyone with Git access can read these commits, including earlier file versions. Your chat is not included.";
    if (
      (await chooseAction(
        behind ? "Pull changes?" : sendNote ? "Send update?" : "Push to Git?",
        prompt + team,
        behind ? "Pull now" : sendNote ? "Push and share" : "Push now",
      )) !== "accept"
    )
      return;
    void perform(
      behind ? "Updating workspace..." : "Pushing the reviewed commit...",
      async () => {
        if (sendNote) {
          working("Checking team access...");
          if (!source.client || !ws.session)
            throw Error("Reconnect to your team before sending.");
          const live = await source.client.checkSignIn(
            ws.session.serverId ? ws.session : undefined,
          );
          if (
            live.project.id !== project.id ||
            live.project.repo !== project.repo ||
            live.project.name !== project.name ||
            guard.current() ||
            !mounted.current
          )
            throw Error(
              "Team access changed. Reopen this project before sending.",
            );
          working("Pushing the reviewed commit...");
        }
        if (behind) await request("sendPull", { target: review.target });
        else {
          const id = "send-" + crypto.randomUUID();
          setUpload(id);
          try {
            await request("sendPush", { target: review.target, id });
          } finally {
            setUpload("");
          }
        }
        inform(
          behind
            ? "Pulled the team version."
            : "Pushed to Git. The team update has not been shared yet.",
        );
        refresh();
        const s = await inspect();
        if (
          s.head !== (behind ? review.target : scope.head) ||
          s.address !== scope.address
        )
          throw Error(
            "The Git operation finished but the branch changed. Review it again.",
          );
        load(s, true);
        setReview({
          ...review,
          summary: behind ? review.commits[0]?.title || "" : review.summary,
        });
        go("share");
        if (sendNote) {
          working("Verifying the pushed commit...");
          await queueRevision(s, review, false);
        }
      },
    );
  }
  const signature = () =>
    JSON.stringify(
      messages().map((m) => [
        m.id,
        m.text,
        m.attachments.map((a) => [
          a.name,
          a.source,
          a.file?.size,
          a.file?.lastModified,
        ]),
      ]),
    );
  async function queueRevision(
    saved: Scope,
    revision: Review,
    withChat: boolean,
    approved = "",
  ) {
    if (!mounted.current) return;
    const before = guard.current();
    if (before) throw Error(before);
    const result = await request<Scope>("sendVerify", { stamp: saved.stamp });
    const problem = guard.current();
    if (!mounted.current) return;
    if (
      problem ||
      saved.stamp !== result.stamp ||
      (withChat &&
        (signature() !== approved ||
          !messages().every(
            (m) => visibleToTeam(m, ws) && m.state !== "working",
          )))
    )
      throw Error(problem || "The chat or revision changed. Review it again.");
    const queued = ws.edit({
      ...entry(
        "handoff",
        withChat ? chat.title : revision.summary || branch,
        saved.head,
      ),
      thread: withChat ? chat.id : undefined,
      branch,
      handoffNote: note.trim() || undefined,
    });
    if (queued === false)
      throw Error(
        "The revision could not be queued. Check team access before retrying.",
      );
    ws.notify(
      "Queued " +
        short(saved.head) +
        " for team sync. Teammates can test the pushed branch in Team work.",
    );
    done();
  }
  function share() {
    if (!scope || !review || (include && !canInclude)) return;
    const snapshot = include ? signature() : "";
    void perform("Verifying the pushed commit...", () =>
      queueRevision(scope, review, include, snapshot),
    );
  }
  const noteField = (
    <label>
      What should teammates test?
      <textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Optional note for Team work"
      />
    </label>
  );
  const local = step === "files" || step === "save";
  return (
    <>
      <section className="sendRevision" aria-label="Send revision">
        <div className="row wrap">
          <strong className="grow">
            {project?.name || "Team project"} / {branch}
          </strong>
          {scope?.head && <code title={scope.head}>{short(scope.head)}</code>}
        </div>
        {local && scope && (
          <small className="sendAddress">{scope.address}</small>
        )}
        {status && <p role="status">{status}</p>}
        {scope && (!issue || reconnecting) && !error && !busy && (
          <>
            {step === "files" && (
              <>
                <h3>Choose files for this version</h3>
                <p>
                  Select whole files, including edits made after staging.
                  Unchecked edits stay local.
                </p>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={paths.size === scope.changes.length}
                    onChange={(e) =>
                      select(
                        new Set(
                          e.target.checked
                            ? scope.changes.map((c) => c.path)
                            : [],
                        ),
                      )
                    }
                  />
                  Select all / {paths.size} selected
                </label>
                <List
                  rows={scope.changes}
                  render={(c, i) => (
                    <label className="row" key={i}>
                      <input
                        type="checkbox"
                        checked={paths.has(c.path)}
                        onChange={() => {
                          const s = new Set(paths);
                          if (!s.delete(c.path)) s.add(c.path);
                          select(s);
                        }}
                      />
                      <span className="grow">
                        {c.oldPath ? c.oldPath + " to " : ""}
                        {c.path}
                      </span>
                      <small>
                        {changeLabels[c.work === "." ? c.index : c.work]}
                        {!paths.has(c.path) && " / Stays local"}
                      </small>
                    </label>
                  )}
                />
                <label>
                  What changed?
                  <input
                    value={message}
                    onChange={(e) => edit(e.target.value)}
                    placeholder="Adjust the dining room lighting"
                  />
                </label>
                {noteField}
              </>
            )}
            {step === "save" && selection && (
              <>
                <h3>Review the local commit</h3>
                <p>{message.trim()}</p>
                <List
                  rows={selection.files}
                  render={(f) => (
                    <div key={f.path} className="row">
                      <span className="grow">
                        {f.oldPath ? f.oldPath + " to " : ""}
                        {f.path}
                      </span>
                      <small>
                        {f.size === null
                          ? "Delete"
                          : f.size.toLocaleString() + " bytes"}
                      </small>
                    </div>
                  )}
                />
                {localEdits(remaining)}
                <p>
                  Nothing is sent yet. Check for passwords, personal files and
                  private assets before saving. Save and check Git creates the
                  commit locally, then reads the team branch. You review the
                  upload next.
                </p>
              </>
            )}
            {!local && (
              <>
                <div className="sendDestination">
                  <small>Git destination / {scope.remote}</small>
                  <div>{scope.address}</div>
                  <strong>{branch}</strong>
                </div>
                {!project?.repo && (
                  <small>
                    The server has no Git address on file. Confirm everyone uses
                    this repository.
                  </small>
                )}
                {localEdits(scope.changes)}
              </>
            )}
            {step === "check" && (
              <>
                <h3>Check the team branch</h3>
                <p>
                  Download branch history to compare with your saved commit,
                  including the default branch for a new workspace. No working
                  files change and nothing is pushed.
                </p>
                {!scope.head && (
                  <p>Save the first commit in this workspace before sending.</p>
                )}
              </>
            )}
            {step === "publish" && review && (
              <>
                {diverged ? (
                  <>
                    <h3>Both sides changed</h3>
                    <p>
                      Your version and the team version have different commits.
                      Review both in Branches and merge the changes before
                      sending. Nothing was pushed.
                    </p>
                  </>
                ) : (
                  <>
                    <h3>
                      {behind
                        ? "The team has newer changes"
                        : "Review what Git will publish"}
                    </h3>
                    {behind ? (
                      <p>
                        {scope.changes.length
                          ? "Save or set aside your local changes in Changes before pulling."
                          : "Pull to update this workspace without creating a merge commit."}
                      </p>
                    ) : (
                      <p>
                        {review.state === "new"
                          ? "This creates a branch with the full history. The list excludes commits confirmed on other Git branches at this destination."
                          : "Everyone with access to this repository can read these commits, including earlier file versions."}{" "}
                        {scope.link
                          ? "This also links your workspace to the remote branch."
                          : ""}{" "}
                        Chat is separate.
                      </p>
                    )}
                    <strong>
                      {review.commits.length}{" "}
                      {review.commits.length === 1 ? "commit" : "commits"}
                    </strong>
                    <List
                      rows={review.commits}
                      render={(c) => (
                        <div key={c.id} className="row">
                          <code title={c.id}>{short(c.id)}</code>
                          <span>{c.title}</span>
                        </div>
                      )}
                    />
                    <details open={review.files.length <= 12}>
                      <summary>
                        Files touched across these commits /{" "}
                        {review.files.length}
                      </summary>
                      <List
                        rows={review.files}
                        render={(f) => <div key={f}>{f}</div>}
                      />
                    </details>
                  </>
                )}
              </>
            )}
            {step === "publish" && !diverged && !behind && (
              <>
                {noteField}
                <p>
                  Send update pushes to Git, then shares this version and note
                  with {project?.name}. For Git only or to attach team chat
                  later, use Push to Git.
                </p>
              </>
            )}
            {step === "share" && review && (
              <>
                <h3>Share the pushed revision</h3>
                <p>{review.summary}</p>
                <p>
                  Send the branch, commit ID and optional note to{" "}
                  {project?.name}. Teammates with Git access can use Test this
                  revision in Team work while the branch still points to this
                  commit.
                </p>
                {noteField}
                {canInclude ? (
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={include}
                      onChange={(e) => includeChat(e.target.checked)}
                    />
                    Include team chat "{chat.title}" with all messages, replies
                    and attachments
                  </label>
                ) : (
                  <small>
                    No chat history will be included. Only synced team chats can
                    be attached.
                  </small>
                )}
                {canInclude && include && (
                  <details>
                    <summary>
                      {history.length} chat entries /{" "}
                      {history.reduce((n, m) => n + m.attachments.length, 0)}{" "}
                      attachments
                    </summary>
                    <List
                      rows={history}
                      render={(m) => (
                        <div key={m.id}>
                          {[
                            m.author,
                            m.text,
                            ...m.attachments.map((a) => a.name),
                          ].join(" / ")}
                        </div>
                      )}
                    />
                  </details>
                )}
              </>
            )}
          </>
        )}
        {historyCheck.indicator || (busy && <small role="status">{busy}</small>)}
        {upload && (
          <div className="row wrap">
            <small className="grow">
              Large files can take a while. Stopping cannot undo data already
              published.
            </small>
            <button
              className="outline"
              onClick={() => {
                void git(root, "cancelPreview", { id: upload })
                  .then(() =>
                    setUpload((current) => (current === upload ? "" : current)),
                  )
                  .catch(() =>
                    warn("Could not stop the upload. Check the Git server."),
                  );
              }}
            >
              Stop upload
            </button>
          </div>
        )}
        {(issue || error) && <p role="alert">{issue || error}</p>}
      </section>
      <footer className="row wrap">
        {draft ? (
          <button className="primary" onClick={files}>
            Open Files
          </button>
        ) : issue && !ws.readyToCopy ? (
          <button onClick={connect}>Team sync</button>
        ) : (
          <button disabled={!!busy} onClick={changes}>
            Review changes
          </button>
        )}
        <span className="grow" />
        {!issue &&
          !busy &&
          (error || !scope ? (
            <>
              <button className="outline" onClick={restart}>
                Start again
              </button>
              {scope && !draft && step === "publish" ? (
                <button
                  className="primary"
                  onClick={() =>
                    perform("Reading the updated branch...", async () => {
                      load(await inspect(), true);
                      inform("Check the team branch before retrying.");
                    })
                  }
                >
                  Refresh branch
                </button>
              ) : (
                scope &&
                !draft && (
                  <button className="primary" onClick={() => warn("")}>
                    Return to review
                  </button>
                )
              )}
            </>
          ) : (
            <>
              {step === "files" && (
                <>
                  {scope.head && (
                    <button disabled={!!paths.size} onClick={() => go("check")}>
                      Use last commit
                    </button>
                  )}
                  <button
                    className="primary"
                    disabled={!message.trim() || !paths.size}
                    onClick={() =>
                      perform("Checking selected files...", async () => {
                        setSelection(
                          await request<Selection>("sendSelection", {
                            paths: picked,
                          }),
                        );
                        go("save");
                      })
                    }
                  >
                    Review commit
                  </button>
                </>
              )}
              {step === "save" && selection && (
                <>
                  <button onClick={() => go("files")}>Back</button>
                  <button onClick={() => save(false)}>Commit locally</button>
                  <button className="primary" onClick={() => save(true)}>
                    Save and check Git
                  </button>
                </>
              )}
              {!local && <button onClick={restart}>Start again</button>}
              {step === "check" && (
                <button
                  className="primary"
                  disabled={!scope.head}
                  onClick={check}
                >
                  Check Git
                </button>
              )}
              {step === "publish" && !diverged && (
                <button
                  disabled={behind && !!scope.changes.length}
                  className={behind ? "primary" : "outline"}
                  onClick={() => update()}
                >
                  {behind ? "Pull changes" : "Push to Git"}
                </button>
              )}
              {step === "publish" && !diverged && !behind && (
                <button className="primary" onClick={() => update(true)}>
                  Send update
                </button>
              )}
              {step === "share" && (
                <button
                  className="primary"
                  disabled={include && !canInclude}
                  onClick={share}
                >
                  Share revision
                </button>
              )}
            </>
          ))}
      </footer>
    </>
  );
}
