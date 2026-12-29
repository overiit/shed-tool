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
import type { Chat, Entry } from "./state";
import type { TerminalTab } from "./terminal";

export function RunTask({
  run,
  chat,
  projectTitle,
  finish,
}: {
  run?: TerminalTab;
  chat: Chat;
  projectTitle: string;
  finish: (task: Entry) => void;
}) {
  const current = run && destination(run, chat);
  const [scope, start] = useState("");
  const [fields, set] = useState(emptyObservations);
  const [preview, review] = useState<{
    scope: string;
    title: string;
    body: string;
  }>();
  const [error, fail] = useState("");
  const [pending, retry] = useState<{
    project: TerminalTab["project"];
    task: Entry;
  }>();
  const [busy, lock] = useState(false);
  const submitted = useRef(false);
  if (!scope && !current) return null;
  const shared = !!run?.project.client;
  const invalid = !current || scope !== current;
  const facts = !invalid && run ? runFacts(run) : undefined;
  const reset = () => {
    start("");
    review(undefined);
    set(emptyObservations);
    retry(undefined);
    fail("");
  };
  const close = async () => {
    if (submitted.current) return;
    const warning = pending
      ? "The task is in Tasks, but local storage failed. Close without retrying?"
      : Object.values(fields).some(Boolean)
        ? "Discard your task draft? Cancel to keep editing."
        : "";
    if (warning && !(await confirmAction(warning))) return;
    reset();
  };
  const change = (patch: Partial<Observations>) => set({ ...fields, ...patch });
  const save = async () => {
    if (submitted.current || !preview || (!pending && (!run || invalid)))
      return;
    submitted.current = true;
    lock(true);
    fail("");
    try {
      let next = pending;
      if (!next && run) {
        const task = saveRunTask(run, chat, fields, preview);
        if (!task) {
          fail(
            "The task was not added. Check the destination and review the draft before trying again.",
          );
          return;
        }
        next = { project: run.project, task };
        retry(next);
      }
      if (!next) return;
      try {
        await next.project.flush(true);
      } catch {
        fail(
          "The task was added, but local storage failed. Check free space and retry saving this task. Team sync may still proceed.",
        );
        return;
      }
      finish(next.task);
      reset();
    } finally {
      submitted.current = false;
      lock(false);
    }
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
            locked={busy}
          >
            <div className="runReport runTask">
              <p>
                <strong>{projectTitle}</strong> / Tasks / To do
              </p>
              {invalid && !pending ? (
                <p role="alert">
                  This run or destination changed. You can copy your draft or
                  return to the original destination.
                </p>
              ) : (
                error && <p role="alert">{error}</p>
              )}
              {preview ? (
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
                      disabled={!facts?.revision}
                      onChange={(e) => change({ revision: e.target.checked })}
                    />
                    <span>
                      Include last Git status before launch
                      <small>
                        {facts?.revision?.replaceAll("`", "") ||
                          "Revision unavailable"}
                      </small>
                    </span>
                  </label>
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={fields.result}
                      disabled={!facts?.result}
                      onChange={(e) => change({ result: e.target.checked })}
                    />
                    <span>
                      Include local result
                      <small>{facts?.result || "Result unavailable"}</small>
                    </span>
                  </label>
                </>
              )}
              {!invalid && (
                <p>
                  {shared
                    ? "Your project team can read this task when it syncs."
                    : run?.project.p.config
                      ? "Disconnected. Save locally, then use Team sync to share local changes after reconnecting."
                      : "This task stays local unless you share it."}{" "}
                  Chat, report text and output are excluded. No agent starts.
                </p>
              )}
            </div>
            <footer className="row">
              <button disabled={busy} onClick={close}>
                {pending ? "Close" : "Cancel"}
              </button>
              <div className="grow" />
              {pending ? (
                <button className="primary" disabled={busy} onClick={save}>
                  {busy ? "Saving..." : "Retry local save"}
                </button>
              ) : preview ? (
                <>
                  <button
                    disabled={busy}
                    onClick={() => {
                      review(undefined);
                      fail("");
                    }}
                  >
                    Edit
                  </button>
                  <button
                    disabled={invalid || busy}
                    className="primary"
                    onClick={save}
                  >
                    {shared ? "Create team task" : "Save local task"}
                  </button>
                </>
              ) : (
                <button
                  className="primary"
                  disabled={invalid || !fields.title.trim()}
                  onClick={() =>
                    review({
                      scope,
                      title: fields.title.trim(),
                      body: taskText(fields, run!),
                    })
                  }
                >
                  Review task
                </button>
              )}
            </footer>
          </Modal>,
          document.body,
        )}
    </>
  );
}
