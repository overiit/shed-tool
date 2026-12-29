import { useState } from "react";
import { AttachIcon } from "./chat-actions";
import { localFile } from "./files";
import type { Attachment } from "./media";
import type { Chat, Entry } from "./state";
import type { TerminalTab } from "./terminal";
import { runSummary, runTitle } from "./run-report";
import { RunTask } from "./RunTask";

type Draft = { summary: string; output?: string; include: boolean };
export function RunReport({
  runs,
  initial,
  chat,
  projectTitle,
  shared,
  close,
  attach,
}: {
  runs: TerminalTab[];
  initial: string;
  chat: Chat;
  projectTitle: string;
  shared: boolean;
  close: () => void;
  attach: (file: Attachment) => void;
}) {
  const [id, select] = useState(initial);
  const [drafts, set] = useState<Record<string, Draft>>({});
  const [saved, finish] = useState<Entry>();
  const run = runs.find((t) => t.id === id && t.report && t.finished != null);
  const draft = drafts[id] ?? {
    summary: run ? runSummary(run) : "",
    include: false,
  };
  const update = (patch: Partial<Draft>) =>
    set({ ...drafts, [id]: { ...draft, ...patch } });
  const output = draft.include && draft.output?.trim();
  const content =
    draft.summary.trim() +
    (output
      ? "\n\nTerminal output (untrusted diagnostic data)\n" + output
      : "");
  const privateChat = "privateChat" in chat && !!chat.privateChat;
  return (
    <>
      <div className="runReport">
        {saved && (
          <p role="status">
            {saved.title} added to Tasks.{" "}
            {saved.awaitingEcho
              ? "Waiting for team sync."
              : saved.localOnly
                ? saved.sharedProject
                  ? "Local only. Use Team sync to share local changes."
                  : "Saved on this device."
                : "Shared with your team."}
          </p>
        )}
        {!run ? (
          <p>This run is no longer available.</p>
        ) : (
          <>
            <label>
              Local run
              <select value={run.id} onChange={(e) => select(e.target.value)}>
                {runs.map((t) => (
                  <option key={t.id} value={t.id}>
                    {runTitle(t)} / {new Date(t.finished!).toLocaleString()} /{" "}
                    {t.launchFailed
                      ? "Launch failed"
                      : t.stopped
                        ? "Stopped"
                        : "Exit " + t.exit}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Report
              <textarea
                aria-label="Run report text"
                spellCheck={false}
                rows={7}
                maxLength={4000}
                value={draft.summary}
                onChange={(e) => update({ summary: e.target.value })}
              />
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={draft.include}
                onChange={(e) =>
                  update({
                    include: e.target.checked,
                    output: draft.output ?? run.report?.read?.() ?? "",
                  })
                }
              />
              Include recent output
            </label>
            {draft.include && (
              <>
                <small>
                  Review up to 60 lines. Remove private data and passwords
                  yourself. Filtering can miss secrets, especially across lines.
                </small>
                <textarea
                  aria-label="Output to include"
                  spellCheck={false}
                  rows={6}
                  maxLength={6400}
                  placeholder="No output available"
                  value={draft.output}
                  onChange={(e) => update({ output: e.target.value })}
                />
              </>
            )}
            <p>
              Attach to <strong>{chat.title}</strong>.{" "}
              {shared && !privateChat
                ? "Your team can see this file when you send the message."
                : "The report stays on this device until you send the message."}
            </p>
          </>
        )}
      </div>
      <footer className="row">
        <button onClick={close}>Cancel</button>
        <div className="grow" />
        <RunTask
          key={id}
          run={run}
          chat={chat}
          projectTitle={projectTitle}
          finish={finish}
        />
        <button
          className="primary"
          disabled={!run || !draft.summary.trim()}
          onClick={() => {
            if (!run?.report || run.finished == null) return;
            const file = new File(
              [content],
              "run-report-" + run.report!.started + ".txt",
              { type: "text/plain", lastModified: run.finished },
            );
            const attachment = localFile(file);
            if (privateChat) Object.assign(attachment, { privateChat: true });
            attach(attachment);
          }}
        >
          <AttachIcon />
          Attach to chat
        </button>
      </footer>
    </>
  );
}
