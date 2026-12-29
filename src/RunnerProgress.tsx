import { useEffect, useMemo, useState } from "react";
import { Check, PackageOpen, Server, X } from "lucide-react";
import { confirmAction } from "./confirm";
import { deviceOS, watchRunner, type Observation } from "./runner-client";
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
export function elapsedTime(
  message: Message,
  now: number,
  working = message.state === "working",
) {
  const job = message.remoteAction;
  const end = working ? now : job?.ended;
  if (
    end == null ||
    (!working &&
      (message.runnerOrigin ||
        (job?.artifact && message.text.startsWith(job.name + " finished in "))))
  )
    return;
  const elapsed = end - message.at;
  return elapsed < 1000 ? "Under 1s" : duration(elapsed);
}

function jobInfo(message: Message): NonNullable<Message["remoteAction"]> {
  return (
    message.remoteAction ?? {
      name: "Agent job",
      device: message.author,
      platform: "",
      zip: false,
      stage: "running",
    }
  );
}
const recoveredLabels = {
  expired: "Runner stopped reporting",
  done: "Result available",
  failed: "Job failed",
  cancelled: "Cancelled on server",
  unavailable: "Job unavailable",
  access: "Check server access",
  unconfirmed: "Cancellation unconfirmed",
};
export function actionStatus(message: Message, now: number) {
  const job = jobInfo(message);
  const recovery = message.runnerOrigin?.recovery;
  if (recovery) return recoveredLabels[recovery];
  if (job.contact === "cancelled") return "Cancelled";
  if (job.contact === "unsent") return "Stopped before sending";
  if (job.contact === "expired") return "Runner stopped reporting";
  if (job.contact === "stopping" && message.state === "working")
    return "Requesting cancellation";
  if (job.contact === "unknown" || message.state === "interrupted")
    return "Outcome unknown";
  if (message.runnerOrigin && message.state === "failed")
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

function useObservation(ws: Workspace, message: Message) {
  const client = ws.canRecover(message) ? ws.client : undefined;
  const [watch, setWatch] = useState<{
    client: Workspace["client"];
    id: string;
  }>();
  const [reading, observe] = useState<Observation>();
  const watching =
    !!client && client === watch?.client && watch.id === message.id;
  const current = watching ? reading : undefined;
  const live = current && "live" in current ? current.live : undefined;
  const recovery = message.runnerOrigin?.recovery;
  const end =
    recovery === "expired" || recovery === "done" || recovery === "failed"
      ? recovery
      : current && "end" in current
        ? current.end
        : undefined;
  const notice = current && "notice" in current ? current : undefined;
  useEffect(() => {
    if (!watching || !watch?.client || end) return;
    const controller = new AbortController();
    void watchRunner(
      watch.client.config,
      watch.id,
      controller.signal,
      (state) => {
        if (ws.client !== watch.client || !ws.canRecover(message))
          return controller.abort();
        if (
          "live" in state &&
          (message.runnerOrigin?.recovery === "access" ||
            message.runnerOrigin?.recovery === "unavailable")
        ) {
          delete message.runnerOrigin.recovery;
          ws.save();
        }
        observe(state);
      },
    );
    return () => controller.abort();
  }, [watching, watch, end, ws, message]);
  const active = watching && !notice?.stopped;
  function toggle() {
    observe(undefined);
    setWatch(active ? undefined : { client, id: message.id });
  }
  return { active, toggle, live, end, notice };
}

function RunnerRecovery({
  ws,
  message,
  watch,
}: {
  ws: Workspace;
  message: Message;
  watch: ReturnType<typeof useObservation>;
}) {
  const client = ws.client;
  const [busy, setBusy] = useState<"cancel" | "retrieve">();
  async function recover(cancel: boolean) {
    setBusy(cancel ? "cancel" : "retrieve");
    try {
      if (
        cancel &&
        !(await confirmAction(
          "Cancel this job if it is still running on the device?",
        ))
      )
        return;
      if (client !== ws.client || !ws.canRecover(message))
        return ws.notify("Reconnect to the original project and account.");
      await ws.recoverJob(message, cancel);
    } catch (error) {
      ws.notify(String(error));
    } finally {
      setBusy(undefined);
    }
  }

  if (!client || !ws.canRecover(message)) return null;
  return (
    <div className="row wrap">
      {!watch.end && (
        <button className="outline" disabled={!!busy} onClick={watch.toggle}>
          {watch.active ? "Stop watching" : "Watch progress"}
        </button>
      )}
      {(!watch.active || watch.end) && (
        <button
          className="outline"
          disabled={!!busy}
          onClick={() => recover(false)}
        >
          {busy === "retrieve" ? "Retrieving..." : "Retrieve runner result"}
        </button>
      )}
      {!watch.end && (
        <button disabled={!!busy} onClick={() => recover(true)}>
          {busy === "cancel"
            ? "Requesting cancellation..."
            : "Cancel runner job"}
        </button>
      )}
    </div>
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
  const watch = useObservation(ws, message);
  const { live, end, notice } = watch;
  const recovery = message.runnerOrigin?.recovery;
  const job = live
    ? {
        ...jobInfo(message),
        ...live,
        contact: undefined,
        ended: undefined,
      }
    : jobInfo(message);
  const working = !end && (message.state === "working" || !!live);
  const [now, clock] = useState(Date.now);
  const elapsed = elapsedTime(message, now, working);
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
  const status = end
    ? recoveredLabels[end]
    : live
      ? actionStatus(
          {
            ...message,
            runnerOrigin: undefined,
            remoteAction: job,
            state: "working",
          },
          now,
        )
      : notice?.stale
        ? "Waiting for server"
        : actionStatus(message, now);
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
    !working && (job.contact === "unknown" || message.state === "interrupted");
  return (
    <section className="runnerProgress" aria-label="Runner job">
      <div className="row wrap">
        <Server />
        <strong className="grow">{job.name}</strong>
        <small>
          {job.device}
          {job.platform && " / " + deviceOS(job.platform)}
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
        {elapsed ? (
          <small title="Total time including setup and transfer">
            {elapsed}
          </small>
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
      {end === "expired" || job.contact === "expired" ? (
        <small>
          No heartbeat for a minute. Check the device before starting another
          job.
        </small>
      ) : end ? (
        <small>
          Retrieve the saved result to update this chat. No edits will be
          applied.
        </small>
      ) : recovery === "unconfirmed" && !live && !notice?.stopped ? (
        <small>
          {notice?.notice || "The job may still be running."} Reconnect and try
          cancelling again.
        </small>
      ) : notice ? (
        <small>
          {notice.notice}
          {notice.stale &&
            ' Last reported step was "' + labels[notice.stale.stage] + '".'}
        </small>
      ) : !live && recovery === "unavailable" ? (
        <small>
          Check the original device. The job may have expired or your access
          changed.
        </small>
      ) : !live && recovery === "access" ? (
        <small>
          Check your server connection and account access before trying again.
        </small>
      ) : job.contact === "unsent" ? (
        <small>No work was sent to the runner.</small>
      ) : job.contact === "cancelled" ? (
        <small>
          The job will not restart. A disconnected runner may take time to stop.
        </small>
      ) : interrupted ? (
        <small>
          {message.runnerOrigin && !ws.canRecover(message)
            ? "Reconnect to the original project and account to check this job."
            : "Check the original job before starting new work. Shed will not run it again automatically."}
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
      <RunnerRecovery ws={ws} message={message} watch={watch} />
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
