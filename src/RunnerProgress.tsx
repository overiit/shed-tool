import { useEffect, useMemo, useState } from "react";
import { Check, PackageOpen, Server, X } from "lucide-react";
import { confirmAction } from "./confirm";
import { deviceOS } from "./runner-client";
import { RecentBuilds } from "./RunnerBuilds";
import { buildHelp } from "./build-help";
import { CopyAction } from "./chat-actions";
import type { Message } from "./state";
import type { Workspace } from "./session";

const labels = {
  local: "Preparing local changes",
  sending: "Sending workspace",
  queued: "Waiting for the runner",
  preparing: "Opening workspace",
  fetching: "Fetching the commit",
  checking: "Checking files",
  running: "Running command",
  collecting: "Checking for edits",
  packaging: "Packaging ZIP",
  uploading: "Uploading build",
  finishing: "Sending results",
  applying: "Applying changes",
};
function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60
    ? seconds + "s"
    : Math.floor(seconds / 60) + "m " + (seconds % 60) + "s";
}

export function actionStatus(message: Message, now: number) {
  const job = message.remoteAction!;
  if (job.contact === "cancelled") return "Cancelled";
  if (job.contact === "unsent") return "Stopped before sending";
  if (job.contact === "expired") return "Runner stopped reporting";
  if (job.contact === "stopping" && message.state === "working")
    return "Requesting cancellation";
  if (job.contact === "unknown" || message.state === "interrupted")
    return "Outcome unknown";
  if (message.state === "failed") return "Action failed";
  if (message.state === "done")
    return job.artifact ? "Build ready" : "Finished";
  if (job.contact === "retrying" || (job.checked && now - job.checked > 10000))
    return "Waiting for server";
  if (job.beat && now - job.beat > 10000) return "Waiting for runner";
  return (
    labels[job.stage] +
    (job.stage === "uploading" && job.percent != null
      ? " (" + job.percent + "%)"
      : "")
  );
}
export function RunnerProgress({
  message,
  ws,
  root,
  open,
}: {
  message: Message;
  ws: Workspace;
  root: string;
  open?: (page: "Runners" | "Changes" | "Files") => void;
}) {
  const job = message.remoteAction!;
  const working = message.state === "working";
  const [now, clock] = useState(Date.now);
  const [show, expand] = useState(false);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => clock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [working]);
  const age = job.beat ? Math.max(0, now - job.beat) : undefined;
  const serverLost =
    job.contact === "retrying" || (!!job.checked && now - job.checked > 10000);
  const delayed = serverLost || (age != null && age > 10000);
  const status = actionStatus(message, now);
  const guidance = useMemo(
    () => buildHelp(message),
    [
      message,
      message.state,
      message.text,
      message.events.length,
      message.runnerOrigin,
      job.contact,
      job.stage,
      job.artifact,
    ],
  );
  const page =
    guidance?.destination === "files"
      ? "Files"
      : guidance?.destination === "changes"
        ? "Changes"
        : "Runners";
  const steps = job.zip
    ? ["Prepare", "Build", "Package", "Upload", "Finish"]
    : ["Prepare", "Run", "Finish"];
  const index =
    job.stage === "running" || job.stage === "collecting"
      ? 1
      : job.stage === "finishing" || job.stage === "applying"
        ? steps.length - 1
        : job.stage === "packaging"
          ? 2
          : job.stage === "uploading"
            ? 3
            : 0;
  const config = ws.client?.config;
  const different =
    job.artifact &&
    (!config ||
      job.artifact.url !== config.url ||
      job.artifact.project !== config.projectId ||
      job.artifact.keyId !== ws.session?.keyId);
  const interrupted =
    job.contact === "unknown" || message.state === "interrupted";
  return (
    <section className="runnerProgress" aria-label="Runner job">
      <div className="row wrap">
        <Server />
        <strong className="grow">{job.name}</strong>
        <small>
          {job.device} / {deviceOS(job.platform)}
        </small>
      </div>
      {job.source && (
        <small
          title={"Commit " + job.source.head + " / Tree " + job.source.tree}
        >
          {job.source.head.slice(0, 12)} /{" "}
          {job.source.count
            ? job.source.count +
              (job.source.count === 1 ? " changed file" : " changed files")
            : "Committed files only"}
        </small>
      )}
      <div className="row wrap">
        <strong role="status" className="grow">
          {status}
        </strong>
        {job.ended || working ? (
          <small>{duration((job.ended || now) - message.at)}</small>
        ) : null}
        {working &&
          job.stage !== "applying" &&
          ws.jobs.get(root)?.message === message && (
            <button
              disabled={job.contact === "stopping"}
              onClick={async () => {
                if (
                  (await confirmAction(
                    "Stop " +
                      job.name +
                      " on " +
                      job.device +
                      "? The runner may need a moment to stop. Check any edits already returned.",
                  )) &&
                  ws.jobs.get(root)?.message === message
                )
                  await ws.stop(root).catch((e) => ws.notify(String(e)));
              }}
            >
              <X />
              Cancel job
            </button>
          )}
      </div>
      {working && job.contact !== "stopping" && (
        <ol>
          {steps.map((step, i) => (
            <li
              key={step}
              data-step={
                i < index
                  ? "done"
                  : i === index && !delayed
                    ? "current"
                    : undefined
              }
            >
              {i < index && <Check />}
              {step}
            </li>
          ))}
        </ol>
      )}
      {job.contact === "unsent" ? (
        <small>No work was sent to the runner.</small>
      ) : job.contact === "cancelled" ? (
        <small>
          The job will not restart. A disconnected runner may take time to stop.
        </small>
      ) : job.contact === "expired" ? (
        <small>
          No heartbeat for a minute. Check the runner before starting another
          job.
        </small>
      ) : interrupted ? (
        <small>
          Check the original job before starting new work. Shed will not run it
          again automatically.
        </small>
      ) : (
        working &&
        job.contact !== "stopping" && (
          <small>
            {serverLost ? "Connection interrupted. Checking status only. " : ""}
            {age != null && (!serverLost || age >= 2000)
              ? age < 2000 && !serverLost
                ? "Heartbeat just now"
                : "Last heartbeat " + duration(age) + " ago"
              : job.stage === "queued"
                ? "The device has not accepted this job yet."
                : job.checked && !serverLost
                  ? "Connected to server. Runner heartbeat unavailable."
                  : null}
          </small>
        )
      )}
      {guidance && (
        <section aria-label="Next step" className="buildGuidance">
          <strong>{guidance.title}</strong>
          <p>{guidance.advice}</p>
          <div className="row wrap">
            {open && (
              <button className="outline" onClick={() => open(page)}>
                Open {page}
              </button>
            )}
            <CopyAction
              label="Copy guidance without logs"
              text={guidance.title + "\n" + guidance.advice}
            />
          </div>
        </section>
      )}
      {job.artifact &&
        (different ? (
          <small>
            Reconnect to the original project and account to open this build.
          </small>
        ) : (
          <>
            <button
              className="outline"
              aria-expanded={show}
              onClick={() => expand(!show)}
            >
              <PackageOpen />
              {show ? "Hide build" : "View build"}
            </button>
            {show && config && (
              <RecentBuilds config={config} refresh={0} job={message.id} />
            )}
          </>
        ))}
    </section>
  );
}
