import {
  runnerCall,
  submitRunner,
  type RunnerJob,
  type Device,
  type Snapshot,
} from "../sync/runner-api";
import { HttpError, pause, type Config } from "../sync/client";
import type { EventLine, Message } from "./state";
import { git, leaf, binary } from "./native";
import { localFile } from "./files";
import { allowed } from "../sync/runner-scope";
import { validStage } from "../sync/protocol";

export type Target = {
  device: Device;
  config: Config;
  action?: string;
  review?: NonNullable<Message["remoteAction"]>["source"];
  terminal?: "done" | "failed" | "cancelled";
};
export const deviceOS = (platform: string) => {
  const [os, arch] = platform.split(" / ");
  const labels: Record<string, string> = {
    win32: "Windows",
    darwin: "macOS",
    linux: "Linux",
  };
  return [labels[os] || os, arch].filter(Boolean).join(" / ");
};

export function resultFiles(result: {
  media?: { name: string; data: string }[];
}) {
  const files: Message["attachments"] = [];
  for (const file of Array.isArray(result.media) ? result.media : []) {
    if (typeof file?.name === "string" && typeof file.data === "string")
      files.push(localFile(new File([binary(file.data)], leaf(file.name))));
  }

  return files;
}
function patchFile(id: string, patch: string) {
  return localFile(
    new File([binary(patch)], "runner-" + id.slice(0, 8) + ".patch", {
      type: "text/plain",
    }),
  );
}

function classify(
  state: string,
  result: Record<string, unknown>,
  expectsZip: boolean,
) {
  const cancelled = state === "cancelled" || result.cancelled === true;
  const artifact = state === "done" && !!result.build;
  let text = typeof result.text === "string" ? result.text : "";
  let error =
    typeof result.error === "string" && result.error
      ? result.error
      : state === "failed"
        ? "Runner stopped. Review the runner logs."
        : undefined;
  if (
    state === "done" &&
    !error &&
    !artifact &&
    (expectsZip || result.buildError)
  ) {
    error =
      typeof result.buildError === "string" && result.buildError
        ? text.includes(result.buildError)
          ? text
          : "Build ZIP unavailable. " + result.buildError
        : "The runner returned no ZIP. Check its output configuration.";
    text = "";
  }
  return { cancelled, artifact, error, text, expired: result.expired === true };
}

function permanent(error: unknown) {
  return (
    error instanceof HttpError &&
    error.code < 500 &&
    ![408, 429].includes(error.code)
  );
}
function outcome(page: {
  state: string;
  expired?: boolean;
  result?: { expired?: boolean };
}): "cancelled" | "done" | "expired" | "failed" | undefined {
  if (page?.state === "cancelled" || page?.state === "done") return page.state;
  if (page?.state === "failed")
    return page.expired === true || page.result?.expired === true
      ? "expired"
      : "failed";
}
export function recordCancellation(message: Message, error: unknown) {
  if (!message.runnerOrigin) return;
  message.runnerOrigin = {
    ...message.runnerOrigin,
    recovery: permanent(error)
      ? error instanceof HttpError && error.code === 404
        ? "unavailable"
        : "access"
      : "unconfirmed",
  };
  if (message.remoteAction) message.remoteAction.contact = "unknown";
}
export async function cancelRunner(
  config: Config,
  id: string,
  eligible = () => true,
) {
  for (let attempt = 0; ; attempt++) {
    if (!eligible()) throw Error("Runner account changed.");
    try {
      const state = outcome(
        await runnerCall(
          config,
          "cancel",
          { id, summary: true, after: Number.MAX_SAFE_INTEGER },
          AbortSignal.timeout(3000),
        ),
      );
      if (!state) throw Error("Unexpected cancellation reply.");
      return state;
    } catch (e) {
      if (permanent(e) || attempt >= 2) throw e;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}
function readProgress(page: {
  state: string;
  stage?: unknown;
  heartbeatMs?: number;
  percent?: number;
}) {
  const checked = Date.now();
  const running = page.state === "running";
  const stage: NonNullable<Message["remoteAction"]>["stage"] = running
    ? validStage(page.stage)
      ? page.stage
      : "running"
    : "queued";
  const beat =
    running &&
    page.heartbeatMs != null &&
    Number.isSafeInteger(page.heartbeatMs) &&
    page.heartbeatMs >= 0
      ? checked - page.heartbeatMs
      : undefined;
  const percent =
    stage === "uploading" &&
    page.percent != null &&
    Number.isInteger(page.percent) &&
    page.percent >= 0 &&
    page.percent <= 100
      ? page.percent
      : undefined;
  return { checked, stage, beat, percent };
}
export type Observation =
  | { live: ReturnType<typeof readProgress> }
  | { end: "done" | "failed" | "cancelled" | "expired" }
  | {
      notice: string;
      stopped?: boolean;
      stale?: ReturnType<typeof readProgress>;
    };

export async function watchRunner(
  config: Config,
  id: string,
  signal: AbortSignal,
  notify: (state: Observation) => void,
) {
  let outage: number | undefined;
  let last: ReturnType<typeof readProgress> | undefined;
  while (!signal.aborted) {
    try {
      const page = await runnerCall(
        config,
        "status",
        { id, summary: true, after: Number.MAX_SAFE_INTEGER },
        AbortSignal.any([signal, AbortSignal.timeout(6000)]),
      );
      if (signal.aborted) return;
      const end = outcome(page);
      if (end) return notify({ end });
      if (!["running", "queued"].includes(page?.state))
        throw Error("Unexpected runner reply.");
      outage = undefined;
      last = readProgress(page);
      notify({ live: last });
    } catch (error) {
      if (signal.aborted) return;
      if (permanent(error))
        return notify({
          notice:
            error instanceof HttpError && error.code === 404
              ? "Job unavailable. Check the original runner."
              : "Check your server connection and account access.",
          stopped: true,
        });
      outage ??= performance.now();
      if (performance.now() - outage >= 60000)
        return notify({
          notice: "Server unavailable. Check the connection and try again.",
          stopped: true,
        });
      notify({
        notice: "Server unavailable. Retrying status only.",
        stale: last,
      });
    }
    await pause(signal, 2000);
  }
}
export async function recoverRunner(
  config: Config,
  id: string,
  expectsZip = false,
) {
  const { state, result } = await runnerCall(config, "status", {
    id,
    after: Number.MAX_SAFE_INTEGER,
  });
  if (state !== "done" && state !== "failed" && state !== "cancelled")
    throw Error(
      "The job is still " +
        state +
        ". Check again later. No new job was started.",
    );
  const files = resultFiles(result);
  if (typeof result.patch === "string" && result.patch)
    files.push(patchFile(id, result.patch));
  const { cancelled, artifact, text, error, expired } = classify(
    state,
    result,
    expectsZip,
  );
  if (!cancelled && !text && !files.length && !error && !artifact)
    throw Error("No saved result is available.");
  return {
    files,
    concepts: result.concepts,
    failed: !!error,
    cancelled,
    expired,
    artifact,
    text: cancelled
      ? "Cancellation recorded by the server."
      : [text, error].filter(Boolean).join("\n"),
  };
}
export class DeviceUnavailable extends Error {
  constructor(
    message: string,
    readonly changed = false,
  ) {
    super(message);
  }
}
export async function checkDevice(
  config: Config,
  device: Device,
  action: string | undefined,
  signal: AbortSignal,
) {
  const latest = (
    await runnerCall<Device[]>(config, "", undefined, signal)
  ).find((item) => item.id === device.id);
  if (!latest?.approved)
    throw new DeviceUnavailable(
      "Runner unavailable. Check access under Settings > Runners or select This computer.",
    );
  if (latest.compatible === false)
    throw new DeviceUnavailable("Update Shed on the runner before retrying.");
  if (!latest.online)
    throw new DeviceUnavailable(
      "Runner offline. Restart it on that computer or select This computer.",
    );
  if (latest.busy)
    throw new DeviceUnavailable(
      "Runner busy. Wait for the active job or choose another device.",
    );
  if (
    !allowed(latest.scope ?? "both", action ? "action" : "agent") ||
    (action &&
      (!latest.actions.includes(action) ||
        latest.name !== device.name ||
        latest.platform !== device.platform ||
        !!latest.builds?.includes(action) !==
          !!device.builds?.includes(action)))
  )
    throw new DeviceUnavailable(
      "The runner no longer offers this work. Cancel and select the device and command again.",
      true,
    );
  return latest;
}
export async function runRemote(
  target: Target,
  root: string,
  message: Message,
  input: {
    id: string;
    readOnly: boolean;
    history: Array<{ tools: EventLine[] }>;
  },
  signal: AbortSignal,
  emit: (line: EventLine) => void,
  persist: () => Promise<void>,
  render: () => void = () => {},
) {
  const { config, device, action } = target;
  const progress = message.remoteAction;
  const origin = message.runnerOrigin;
  delete message.runnerOrigin;
  const id = input.id;
  const note = (text: string) => emit({ id, type: "runner", text });
  const cancelled = async () => {
    const state = await cancelRunner(config, id).catch((error) =>
      recordCancellation(message, error),
    );
    if (state === "cancelled") {
      delete message.runnerOrigin;
      if (progress) progress.contact = "cancelled";
    } else if (state && message.runnerOrigin) {
      message.runnerOrigin = { ...message.runnerOrigin, recovery: state };
      if (progress) progress.contact = "unknown";
    }
  };
  note("Checking " + device.name);
  await checkDevice(config, device, action, signal);
  note("Preparing workspace for " + device.name);
  const snapshot = await git<Snapshot>(root, "runnerSnapshot", {
    checkpoint: message.checkpoint,
  });
  signal.throwIfAborted();
  if (action) {
    if (
      !target.review ||
      target.review.head !== snapshot.head ||
      target.review.tree !== snapshot.tree
    )
      throw Error(
        "Workspace changed since review. No workspace files were sent. Review the command again in Runners.",
      );
    if (progress) progress.source = target.review;
  }
  const request = action
    ? undefined
    : {
        ...input,
        history: input.history.map((turn) => ({
          ...turn,
          tools: turn.tools.map(({ id, type, text, status, usage }) => ({
            id,
            type,
            text,
            status,
            usage,
          })),
        })),
      };
  const data: RunnerJob = {
    ...snapshot,
    id,
    device: device.id,
    kind: action ? "action" : "agent",
    action,
    expectsZip: progress?.zip,
    request,
  };
  if (new Blob([JSON.stringify(data)]).size > 48 * 1024 * 1024)
    throw Error(
      "Runner payload exceeds 48 MiB. Commit and push large files or start another chat.",
    );
  let after = 0,
    last = "",
    submitting = false,
    submitted = false,
    firstFailure = 0,
    failures = 0;
  try {
    if (!origin)
      throw Error("Reconnect to Team sync before starting a runner job.");
    message.runnerOrigin = origin;
    try {
      await persist();
      signal.throwIfAborted();
    } catch (e) {
      delete message.runnerOrigin;
      throw e;
    }
    submitting = true;
    if (progress) {
      progress.stage = "sending";
      render();
    }
    await submitRunner(config, data, signal);
    submitting = false;
    submitted = true;

    if (progress) {
      progress.stage = "queued";
      progress.checked = Date.now();
      render();
    }
    for (;;) {
      signal.throwIfAborted();
      let page;
      try {
        page = await runnerCall(config, "status", { id, after }, signal);
        signal.throwIfAborted();
        if (
          !["queued", "running", "failed", "cancelled", "done"].includes(
            page?.state,
          ) ||
          !Array.isArray(page.events) ||
          !Number.isSafeInteger(page.after) ||
          page.after < after ||
          (page.more && page.after === after)
        )
          throw Error("Invalid runner status.");

        if (progress) {
          const { checked, beat, stage, percent } = readProgress(page);
          progress.checked = checked;
          progress.beat = beat;
          progress.contact = undefined;
          if (page.state === "running") {
            const changed =
              progress.stage !== stage || progress.percent !== percent;
            progress.stage = stage;
            progress.percent = percent;
            if (changed) render();
          }
        }
        if (failures) note("Runner reconnected");
        failures = 0;
      } catch (e) {
        if (++failures === 1) firstFailure = performance.now();
        if (
          signal.aborted ||
          permanent(e) ||
          failures > 45 ||
          (failures >= 3 && performance.now() - firstFailure >= 60000)
        )
          throw e;
        if (failures === 1) {
          if (progress) progress.contact = "retrying";
          note("Runner connection interrupted. Retrying status only.");
        }
        await new Promise((resolve) => setTimeout(resolve, 1200));
        continue;
      }
      if (page.state !== last) {
        last = page.state;
        note(device.name + " / " + last);
      }
      for (const row of page.events) {
        if (
          !row ||
          typeof row.text !== "string" ||
          typeof row.type !== "string"
        )
          continue;
        emit({
          id,
          type: row.type,
          text: row.text,
          status: typeof row.status === "string" ? row.status : undefined,
          usage: row.usage,
          callId:
            typeof row.callId === "string"
              ? row.callId.slice(0, 200)
              : undefined,
          exitCode: Number.isSafeInteger(row.exitCode)
            ? row.exitCode
            : undefined,
          detail:
            typeof row.detail === "string"
              ? row.detail.slice(0, 8000)
              : undefined,
        });
      }
      after = page.after;
      if (page.more) continue;
      if (last === "cancelled") {
        target.terminal = last;
        delete message.runnerOrigin;
        if (progress) progress.contact = "cancelled";
        return { cancelled: true };
      }
      if (last === "done" || last === "failed") {
        target.terminal = last;
        submitted = false;
        const result = page.result;
        const outcome = classify(last, result, !!progress?.zip);
        let error = outcome.error;
        if (progress) {
          progress.beat = progress.checked = undefined;
          if (outcome.expired) progress.contact = "expired";
          if (outcome.artifact) progress.artifact = origin;
        }
        const previews = resultFiles(result);
        if (typeof result.patch === "string" && result.patch) {
          if (input.readOnly)
            throw Error("Runner returned changes during read-only review.");
          signal.throwIfAborted();
          try {
            if (action && error) throw Error(error);
            if (progress) {
              progress.stage = "applying";
              render();
            }
            await git(root, "runnerApply", {
              head: snapshot.head,
              tree: snapshot.tree,
              patch: result.patch,
            });
            note("Changes are ready to playtest here");
          } catch (e) {
            message.attachments.push(patchFile(id, result.patch));
            error =
              (e instanceof Error ? e.message : String(e)) +
              " Attached the proposed changes as a patch.";
          }
        }
        message.attachments.push(...previews);
        delete message.runnerOrigin;
        return {
          text: outcome.text,
          concepts: result.concepts,
          cancelled: !!result.cancelled,
          error,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  } catch (e) {
    if (submitting && e instanceof HttpError && e.code < 500)
      delete message.runnerOrigin;
    if ((submitted || submitting) && message.runnerOrigin) {
      if (signal.aborted) await cancelled();
      else {
        if (progress) progress.contact = "unknown";
        if (submitted)
          throw Error(
            "Lost contact with the server. The job may still be running. Reconnect and retrieve its result before starting again. " +
              String(e),
          );
      }
    }
    throw e;
  }
}
