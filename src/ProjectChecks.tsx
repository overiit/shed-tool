import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CircleAlert,
  FlaskConical,
  Hammer,
  ListChecks,
  RotateCw,
  Square,
  Terminal,
} from "lucide-react";
import {
  checkReason,
  checkTypes,
  historyFor,
  signature,
  type Revision,
} from "./check-meta";
import { git, type Repo } from "./native";
import { Modal } from "./ui";
import type { useCurrentVersion } from "./PlayCurrent";
import type { TerminalTab } from "./terminal";

export type CheckActions = Pick<
  ReturnType<typeof useCurrentVersion>,
  | "project"
  | "run"
  | "review"
  | "setup"
  | "saved"
  | "stored"
  | "stop"
  | "blocked"
>;
type Comparison = { revision?: Revision; test: string; build: string };
export function ProjectChecks({
  repo,
  play,
  tabs,
  logs,
  showLog,
}: {
  repo: Repo;
  play: CheckActions;
  tabs: TerminalTab[];
  logs: string[];
  showLog: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [refresh, checkAgain] = useState(0);
  const { root } = repo;
  const { project, saved } = play;
  const summary = tabs
    .filter((t) => t.shortcut === "test" || t.shortcut === "build")
    .map((t) => [t.id, t.exit])
    .join("/");
  const history = useMemo(
    () => historyFor(project, root),
    [root, project, summary, refresh],
  );
  const hasResults = !!(history.test || history.build);
  const [snapshot, compare] = useState<Comparison>();
  const commands = JSON.stringify(
    checkTypes.map((k) => [saved[k]?.id, saved[k]?.title, saved[k]?.body]),
  );
  useEffect(() => {
    compare(undefined);
    if (!hasResults) return;
    let active = true;
    let timer: number;
    async function inspect() {
      if (!document.hidden) {
        const [revision, test, build] = await Promise.all([
          git<Revision>(root, "checkState").catch(() => undefined),
          signature(saved.test).catch(() => ""),
          signature(saved.build).catch(() => ""),
        ]);
        if (active) compare({ revision, test, build });
      }
      if (active) timer = window.setTimeout(inspect, open ? 4000 : 15000);
    }
    void inspect();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [repo, history, commands, open, hasResults, root]);
  const rows = checkTypes.map((kind) => {
    const last = history[kind];
    const action = saved[kind];
    const running = tabs.find((t) => t.shortcut === kind && t.exit == null);
    const previous = last && tabs.find((t) => t.id === last.id);
    const logId =
      running?.id ||
      previous?.id ||
      (last && logs.includes(last.id) ? last.id : undefined);
    const reason =
      last && snapshot && checkReason(last, snapshot[kind], snapshot.revision);
    const outcome = last
      ? last.code === 0
        ? "Passed"
        : "Failed"
      : "No result";
    const pending = !!last && !snapshot;
    const label = running
      ? "Running"
      : pending
        ? "Checking files..."
        : reason
          ? "Out of date"
          : outcome;
    return {
      kind,
      last,
      action,
      running,
      logId,
      reason,
      outcome,
      label,
      pending,
    };
  });
  const active = rows.find((r) => r.running);
  const failed = rows.filter((r) => r.label === "Failed");
  const directFailure = failed.some((r) => r.last && logs.includes(r.last.id));
  const pending = rows.some((r) => r.pending);
  const passed = rows.filter((r) => r.label === "Passed").length;
  const stale = rows.some((r) => r.reason);
  const label = active
    ? active.kind === "test"
      ? "Testing"
      : "Building"
    : pending
      ? "Checking..."
      : failed.length
        ? directFailure
          ? "Checks"
          : "Checks failed"
        : stale
          ? "Out of date"
          : passed === 2
            ? "Checks passed"
            : passed
              ? "1 of 2 passed"
              : "Not checked";
  const Icon =
    failed.length && !directFailure
      ? CircleAlert
      : passed === 2
        ? Check
        : ListChecks;
  const close = () => setOpen(false);
  const act = (fn: () => unknown) => () => {
    close();
    fn();
  };
  const revision = snapshot?.revision;
  const dirty = revision?.dirty ?? repo.changes.length;
  return (
    <>
      <button
        className="checksButton"
        data-state={
          failed.length && !directFailure
            ? "failed"
            : passed === 2
              ? "passed"
              : ""
        }
        title="Project checks"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon />
        {label}
      </button>
      {open &&
        createPortal(
          <Modal title="Project checks" close={close}>
            <div className="projectChecks">
              <div className="row">
                <strong className="grow">
                  {revision?.branch || repo.branch || "Detached"}
                </strong>
                <small>
                  {(revision?.head ?? repo.head).slice(0, 9) || "No commits"} /{" "}
                  {dirty
                    ? dirty === 1
                      ? "1 local change"
                      : dirty + " local changes"
                    : "Clean checkout"}
                </small>
                <button
                  title="Check for file changes"
                  onClick={() => checkAgain((n) => n + 1)}
                >
                  <RotateCw />
                </button>
              </div>
              {rows.map(
                ({
                  kind,
                  action,
                  last,
                  running,
                  logId,
                  reason,
                  label,
                  outcome,
                }) => {
                  const test = kind === "test";
                  const title = test ? "Tests" : "Build";
                  const KindIcon = test ? FlaskConical : Hammer;
                  return (
                    <section key={kind} aria-label={title}>
                      <div className="row">
                        <KindIcon />
                        <strong>{title}</strong>
                        <span className="checkOutcome" data-result={label}>
                          {label}
                        </span>
                      </div>
                      {last && (
                        <small>
                          {reason ? reason + ". " : ""}
                          {outcome} {new Date(last.time).toLocaleString()}
                          {last.revision
                            ? " on " +
                              last.revision.branch +
                              " / " +
                              (last.revision.head.slice(0, 8) || "No commits") +
                              (last.revision.dirty ? " with local edits" : "")
                            : ""}
                          {last.code ? " / Exit " + last.code : ""}
                        </small>
                      )}
                      {action && <code>{action.body}</code>}
                      <div className="row controls">
                        {logId ? (
                          <button onClick={act(() => showLog(logId))}>
                            <Terminal />
                            Show output
                          </button>
                        ) : last ? (
                          <small>Output closed</small>
                        ) : null}
                        <div className="grow" />
                        {action && !running && (
                          <button onClick={act(() => play.review(action))}>
                            Edit
                          </button>
                        )}
                        {running ? (
                          <button
                            className="stopRun"
                            disabled={running.stopped}
                            onClick={act(() => play.stop(running))}
                          >
                            <Square />
                            Stop
                          </button>
                        ) : action ? (
                          <button
                            className="outline"
                            disabled={play.blocked(action.body)}
                            onClick={act(() => play.run(action))}
                          >
                            {test
                              ? last
                                ? "Rerun tests"
                                : "Run tests"
                              : last
                                ? "Rebuild"
                                : "Run build"}
                          </button>
                        ) : (
                          <button
                            className="outline"
                            onClick={act(() => play.setup(kind))}
                          >
                            {(play.stored[kind] ? "Review " : "Set up ") +
                              (test ? "tests" : "build")}
                          </button>
                        )}
                      </div>
                    </section>
                  );
                },
              )}
              <small>
                Only saved files count. Git-ignored files and unsaved editor
                changes are excluded. Results stay on this device. Terminal
                output lasts for this session.
              </small>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}
