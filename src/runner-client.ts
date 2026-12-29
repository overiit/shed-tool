import {
  runnerCall,
  submitRunner,
  type RunnerJob,
  type Device,
  type Snapshot,
} from "../sync/runner-api";
import { HttpError, type Config } from "../sync/client";
import type { EventLine, Message } from "./state";
import { git, leaf } from "./native";
import { localFile } from "./files";
import { allowed } from "../sync/runner-scope";

export type Target = { device: Device; config: Config; action?: string };
function binary(data: string) {
  if (typeof Uint8Array.fromBase64 === "function")
    return Uint8Array.fromBase64(data);
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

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

export async function recoverRunner(config: Config, id: string) {
  const { state, result } = await runnerCall(config, "status", {
    id,
    after: Number.MAX_SAFE_INTEGER,
  });
  if (state !== "done" && state !== "failed")
    throw Error("Runner job is " + state + ".");
  const files = resultFiles(result);
  if (typeof result.patch === "string" && result.patch)
    files.push(patchFile(id, result.patch));
  const text = typeof result.text === "string" ? result.text : "";
  if (!text && !files.length)
    throw Error(result.error || "No saved result is available.");
  return {
    files,
    concepts: result.concepts,
    cancelled: !!result.cancelled,
    failed: state === "failed",
    text:
      state === "failed"
        ? [text, result.error || "Runner job failed."]
            .filter(Boolean)
            .join("\n")
        : text,
  };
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
) {
  const { config, device, action } = target;
  const origin = message.runnerOrigin;
  delete message.runnerOrigin;
  const id = input.id;
  const note = (text: string) => emit({ id, type: "runner", text });
  const cancelled = async () => {
    const result = await runnerCall(config, "cancel", { id }).catch(() => null);
    if (result?.state === "cancelled") delete message.runnerOrigin;
  };
  note("Checking " + device.name);
  const latest = (
    await runnerCall<Device[]>(config, "", undefined, signal)
  ).find((item) => item.id === device.id);
  if (!latest?.approved)
    throw Error(
      "Runner unavailable. Check access under Settings > Runners or select This computer.",
    );
  if (latest.compatible === false)
    throw Error("Update Shed on the runner before retrying.");
  if (!latest.online)
    throw Error(
      "Runner offline. Restart it on that computer or select This computer.",
    );
  if (latest.busy)
    throw Error(
      "Runner busy. Wait for the active job or choose another device.",
    );
  if (
    !allowed(latest.scope ?? "both", action ? "action" : "agent") ||
    (action && !latest.actions.includes(action))
  )
    throw Error(
      "The runner no longer offers this work. Review device access in Settings > Runners.",
    );
  note("Preparing workspace for " + device.name);
  const snapshot = await git<Snapshot>(root, "runnerSnapshot", {
    checkpoint: message.checkpoint,
  });
  signal.throwIfAborted();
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
    request,
  };
  if (new Blob([JSON.stringify(data)]).size > 48 * 1024 * 1024)
    throw Error(
      "Runner payload exceeds 48 MiB. Commit and push large files or start another chat.",
    );
  let after = 0,
    last = "",
    submitted = false,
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
    await submitRunner(config, data, signal);
    submitted = true;
    for (;;) {
      signal.throwIfAborted();
      let page;
      try {
        page = await runnerCall(config, "status", { id, after }, signal);
        if (failures) note("Runner reconnected");
        failures = 0;
      } catch (e) {
        if (
          signal.aborted ||
          (e instanceof HttpError && e.code < 500) ||
          ++failures > 45
        )
          throw e;
        if (failures === 1) note("Runner connection interrupted. Retrying.");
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
        delete message.runnerOrigin;
        return { cancelled: true };
      }
      if (last === "done" || last === "failed") {
        submitted = false;
        const result = page.result;
        const previews = resultFiles(result);
        let error =
          typeof result.error === "string"
            ? result.error
            : last === "failed"
              ? "Runner stopped. Review the runner logs."
              : undefined;
        if (typeof result.patch === "string" && result.patch) {
          if (input.readOnly)
            throw Error("Runner returned changes during read-only review.");
          signal.throwIfAborted();
          try {
            if (action && error) throw Error(error);
            await git(root, "runnerApply", {
              head: snapshot.head,
              tree: snapshot.tree,
              patch: result.patch,
            });
            note("Changes are ready to playtest here");
          } catch (e) {
            message.attachments.push(patchFile(id, result.patch));
            error = String(e) + " Attached the proposed changes as a patch.";
          }
        }
        message.attachments.push(...previews);
        delete message.runnerOrigin;
        return {
          text: typeof result.text === "string" ? result.text : "",
          concepts: result.concepts,
          cancelled: !!result.cancelled,
          error,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  } finally {
    if (submitted) await cancelled();
  }
}
