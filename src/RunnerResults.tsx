import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { git } from "./native";
import { RecentBuilds } from "./RunnerBuilds";
import { actionStatus } from "./RunnerProgress";
import { buildHelp } from "./build-help";
import { Activity } from "./Activity";
import type { Message, Chat } from "./state";
import type { Workspace } from "./session";
import type { Config } from "../sync/client";

type Run = Message & { remoteAction: NonNullable<Message["remoteAction"]> };
export function workspaceRuns(ws: Workspace, chat: Chat): Run[] {
  const config = ws.client?.config;
  const key = ws.session?.keyId;
  if (chat.privateChat || !key || !config?.projectId) return [];
  const threads = new Set(
    ws.p.chats
      .filter((c) => c.branch === chat.branch && !c.privateChat)
      .map((c) => c.id),
  );
  return ws.p.messages
    .filter((m): m is Run => {
      if (
        !m.remoteAction ||
        m.usageSource !== "runner" ||
        m.role !== "assistant" ||
        m.privateChat ||
        m.branch !== chat.branch ||
        !threads.has(m.thread) ||
        !m.state ||
        m.state === "working"
      )
        return false;
      const source =
        m.remoteAction.origin || m.runnerOrigin || m.remoteAction.artifact;
      if (!source || (m.sharedProject && m.sharedProject !== config.projectId))
        return false;
      return [source, m.runnerOrigin, m.remoteAction.artifact].every(
        (origin) =>
          !origin ||
          (origin.url === config.url &&
            origin.project === config.projectId &&
            origin.keyId === key),
      );
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, 30);
}
function outcome(row: Run) {
  const text = actionStatus(row, Date.now());
  return text === "Build ready" ? "Build finished" : text;
}
export function LatestRun({ row, open }: { row: Run; open: () => void }) {
  return (
    <button className="row runnerLast" onClick={open}>
      <span className="grow">
        <small>Latest run on {row.branch}</small>
        <strong>
          {row.remoteAction.name} on {row.remoteAction.device}
        </strong>
      </span>
      <span data-failed={row.state !== "done"}>{outcome(row)}</span>
      <ChevronRight />
    </button>
  );
}
function CheckFiles({ root, row }: { root: string; row: Run }) {
  const source = row.remoteAction.source;
  const [busy, wait] = useState(false);
  const [result, set] = useState("");
  if (
    !source ||
    !source.head ||
    !source.tree ||
    row.remoteAction.contact === "unsent"
  )
    return null;
  const compare = async () => {
    wait(true);
    set("");
    try {
      const current = await git<{ head: string; tree: string }>(
        root,
        "runnerSnapshot",
        { review: true },
      );
      if (!current?.head || !current.tree) throw Error();
      const label =
        current.head !== source.head
          ? current.tree === source.tree
            ? "Different commit, same saved files"
            : "Different commit and saved files"
          : current.tree !== source.tree
            ? "Saved files differ"
            : "Saved files and commit matched";
      set(label + " at " + new Date().toLocaleTimeString() + ".");
    } catch (error) {
      set(
        String(error).includes("Runner patches are limited")
          ? "Too many changes for a runner comparison. The encoded patch exceeds 24 MiB."
          : "Could not check the saved files. Check Git status and try again.",
      );
    } finally {
      wait(false);
    }
  };
  return (
    <div className="resultFiles">
      <div className="row wrap">
        <code>{source.head.slice(0, 10)}</code>
        <span className="grow">
          {source.count
            ? source.count +
              (source.count === 1 ? " saved change" : " saved changes")
            : "Committed files only"}
        </span>
        <button className="outline" disabled={busy} onClick={compare}>
          {busy ? "Checking..." : "Compare saved files"}
        </button>
      </div>
      {result && <div role="status">{result}</div>}
      <small>
        Compares the sent version with saved files on this device. Unsaved text
        and ignored new files are excluded.
      </small>
    </div>
  );
}
export function RunnerResults({
  runs,
  config,
  refresh,
  root,
  open,
}: {
  runs: Run[];
  config: Config;
  refresh: number;
  root: string;
  open?: (row: Message) => void;
}) {
  const [id, select] = useState(runs[0]?.id ?? "all");
  const selected = runs.find((r) => r.id === id);
  if (id !== "all" && !selected && runs.length)
    return (
      <div>
        <p>The selected run is no longer in recent history.</p>
        <button className="outline" onClick={() => select(runs[0].id)}>
          View latest run
        </button>
      </div>
    );
  const current = selected ?? runs[0];
  const all = id === "all" || !current;
  const help = !all && buildHelp(current);
  return (
    <>
      {current && (
        <section className="runnerHistory" aria-label="Workspace runs">
          <div className="row wrap">
            <strong className="grow">Runs on {current.branch}</strong>
            <button onClick={() => select(all ? runs[0].id : "all")}>
              {all ? "Back to latest run" : "All downloads"}
            </button>
          </div>
          {!all && (
            <>
              {runs.length > 1 && (
                <select
                  aria-label="Workspace run"
                  value={current.id}
                  onChange={(e) => select(e.target.value)}
                >
                  {runs.map((r, i) => (
                    <option key={r.id} value={r.id}>
                      {i === 0 ? "Latest / " : ""}
                      {r.remoteAction.name} /{" "}
                      {new Date(r.at).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </option>
                  ))}
                </select>
              )}
              <section key={current.id} className="runnerCard">
                <div className="row wrap">
                  <div className="grow">
                    <strong data-failed={current.state !== "done"}>
                      {outcome(current)}
                    </strong>
                    <small>
                      {current.remoteAction.name} on{" "}
                      {current.remoteAction.device} /{" "}
                      {new Date(current.at).toLocaleString()}
                    </small>
                  </div>
                  {open && (
                    <button className="outline" onClick={() => open(current)}>
                      Open chat
                    </button>
                  )}
                </div>
                {help && <p>{help.advice}</p>}
                {current.state === "failed" &&
                  !current.events.some((e) => e.type === "error") && (
                    <small>
                      Open the original chat for the failure message.
                    </small>
                  )}
                <CheckFiles key={refresh} root={root} row={current} />
                <Activity message={current} />
              </section>
            </>
          )}
        </section>
      )}
      {all ? (
        <RecentBuilds key="all" config={config} refresh={refresh} />
      ) : current.remoteAction.artifact ? (
        <RecentBuilds
          key={current.id}
          config={config}
          refresh={refresh}
          job={current.id}
        />
      ) : null}
    </>
  );
}
