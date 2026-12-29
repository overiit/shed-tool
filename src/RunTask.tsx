import { useState, useRef } from "react";
import { createPortal } from "react-dom";
import { ClipboardList } from "lucide-react";
import { confirmAction } from "./confirm";
import {
  destination,
  emptyObservations,
  runFacts,
  saveRunTask,
  taskText,
  type Observations,
} from "./run-task";
import { Modal } from "./ui";
import { Blocks } from "./blocks";
import type { Chat } from "./state";
import type { TerminalTab } from "./terminal";

export function RunTask({
  run,
  chat,
  projectTitle,
  finish,
}: {
  run: TerminalTab;
  chat: Chat;
  projectTitle: string;
  finish: () => void;
}) {
  const current = destination(run, chat);
  const [scope, start] = useState("");
  const [fields, set] = useState(emptyObservations);
  const [preview, review] = useState<{
    scope: string;
    title: string;
    body: string;
  }>();
  const [failed, fail] = useState(false);
  const submitted = useRef(false);
  if (!scope && !current) return null;
  const shared = !!run.project.p.config;
  const facts = runFacts(run);
  const invalid = scope !== current || failed;
  const close = async () => {
    if (
      fields !== emptyObservations &&
      !(await confirmAction("Discard your task draft? Cancel to keep editing."))
    )
      return;
    start("");
    review(undefined);
    set(emptyObservations);
    fail(false);
  };
  const change = (patch: Partial<Observations>) => set({ ...fields, ...patch });
  const save = () => {
    if (!preview || invalid || submitted.current) return;
    submitted.current = true;
    const task = saveRunTask(run, chat, fields, preview);
    if (!task) {
      submitted.current = false;
      fail(true);
      return;
    }
    run.project.notify(
      task.awaitingEcho
        ? "Added to Tasks. Waiting for team sync."
        : "Added to Tasks on this device.",
    );
    finish();
  };
  return (
    <>
      <button className="outline" type="button" onClick={() => start(current!)}>
        <ClipboardList />
        Create task
      </button>
      {scope &&
        createPortal(
          <Modal
            title={preview ? "Review task" : "New task from run"}
            close={close}
          >
            <div className="runReport runTask">
              <p>
                <strong>{projectTitle}</strong> / Tasks / To do
              </p>
              {invalid ? (
                <p role="alert">
                  This run or destination changed. Close this draft and review
                  the run again.
                </p>
              ) : preview ? (
                <div className="taskProof">
                  <strong>{preview.title}</strong>
                  {preview.body && (
                    <>
                      <Blocks label="Task details" value={preview.body} />
                      <details>
                        <summary>View Markdown</summary>
                        <pre>{preview.body}</pre>
                      </details>
                    </>
                  )}
                </div>
              ) : (
                <>
                  <label>
                    Task title
                    <input
                      autoFocus
                      maxLength={150}
                      value={fields.title}
                      placeholder="What should someone check?"
                      onChange={(e) => change({ title: e.target.value })}
                    />
                  </label>
                  <label>
                    Steps to reproduce
                    <textarea
                      maxLength={2400}
                      rows={3}
                      value={fields.steps}
                      placeholder="One step per line"
                      onChange={(e) => change({ steps: e.target.value })}
                    />
                  </label>
                  <div className="observations">
                    <label>
                      Expected
                      <textarea
                        maxLength={1600}
                        rows={2}
                        value={fields.expected}
                        placeholder="What should happen?"
                        onChange={(e) => change({ expected: e.target.value })}
                      />
                    </label>
                    <label>
                      Observed
                      <textarea
                        maxLength={1600}
                        rows={2}
                        value={fields.actual}
                        placeholder="What happened?"
                        onChange={(e) => change({ actual: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={fields.revision}
                      disabled={!facts.revision}
                      onChange={(e) => change({ revision: e.target.checked })}
                    />
                    <span>
                      Include last Git status before launch
                      <small>
                        {facts.revision?.replaceAll("`", "") ||
                          "Revision unavailable"}
                      </small>
                    </span>
                  </label>
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={fields.result}
                      onChange={(e) => change({ result: e.target.checked })}
                    />
                    <span>
                      Include local result<small>{facts.result}</small>
                    </span>
                  </label>
                </>
              )}
              {!invalid && (
                <p>
                  {shared
                    ? "Your project team can read this task when it syncs."
                    : "This task stays local unless you share it."}{" "}
                  Chat, report text and output are excluded. No agent starts.
                </p>
              )}
            </div>
            <footer className="row">
              <button onClick={close}>Cancel</button>
              <div className="grow" />
              {!invalid &&
                (preview ? (
                  <>
                    <button onClick={() => review(undefined)}>Edit</button>
                    <button className="primary" onClick={save}>
                      {shared ? "Create team task" : "Save local task"}
                    </button>
                  </>
                ) : (
                  <button
                    className="primary"
                    disabled={!fields.title.trim()}
                    onClick={() =>
                      review({
                        scope,
                        title: fields.title.trim(),
                        body: taskText(fields, run),
                      })
                    }
                  >
                    Review task
                  </button>
                ))}
            </footer>
          </Modal>,
          document.body,
        )}
    </>
  );
}
