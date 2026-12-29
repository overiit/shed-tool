import { useEffect, useRef, useState } from "react";
import { HttpError, pause } from "../sync/client";
import { DeviceUnavailable } from "./runner-client";
import type { Device } from "../sync/runner-api";
import { validCheck } from "../sync/runner-check";

export function actionCheck(device: Device, action: string, previous = false) {
  const { check, actions, checkUntil } = device;
  const index = actions.indexOf(action);
  if (
    !device.approved ||
    device.scope === "agents" ||
    !device.online ||
    device.busy ||
    device.compatible === false ||
    index < 0 ||
    !checkUntil ||
    (!previous && Date.now() >= checkUntil) ||
    !validCheck(check, actions.length)
  )
    return;
  const tool = check.tools[index];
  const issues: string[] = [];
  if (!check.checkout)
    issues.push("Check that the paired Git folder is still accessible.");
  if (!check.git) issues.push("Git was not found. Install Git or update PATH.");
  if (!check.helper) issues.push("Restore the bundled shed-agent helper.");
  if (!check.temporary)
    issues.push("The temporary workspace folder needs write access.");
  if (check.disk === "low")
    issues.push("Less than 2 GiB free. Check how much space this task needs.");
  if (tool && !tool.found && (tool.name !== "git" || check.git))
    issues.push(
      tool.name === "xcodebuild" && !device.platform.startsWith("darwin")
        ? "xcodebuild needs a Mac. Choose a macOS runner with Xcode installed."
        : tool.name +
            " was not found on PATH. Check the installation and restart the runner.",
    );
  const notes: string[] = [];
  if (!check.lfs)
    notes.push(
      "Git LFS was not found on PATH. Check large assets if your project uses LFS.",
    );
  if (!tool) notes.push("Custom command. Check its tools on the runner.");
  if (check.disk === "unknown") notes.push("Free space could not be checked.");
  const found = [
    tool?.found && tool.name !== "git" && tool.name + " on PATH",
    check.git && "Git on PATH",
    check.lfs && "Git LFS on PATH",
    check.helper && "helper file",
    check.checkout && "Git folder",
    check.temporary && "temp folder",
    check.disk === "ok" && "at least 2 GiB free",
  ]
    .filter(Boolean)
    .join(", ");
  return { issues, notes, found, tool: tool?.name };
}
export function RunnerCheck({
  device,
  action,
  refresh,
}: {
  device: Device;
  action: string;
  refresh: (signal: AbortSignal) => Promise<Device>;
}) {
  const region = useRef<HTMLDivElement>(null);
  const [latest, update] = useState(device);
  const [expiry, expire] = useState(0);
  const [problem, reportProblem] = useState<{
    message: string;
    changed?: boolean;
  }>();
  const report = actionCheck(latest, action, true);
  const fresh = !!report && Date.now() < (latest.checkUntil ?? 0);
  useEffect(() => {
    if (fresh) {
      const timer = window.setTimeout(
        () => expire((n) => n + 1),
        Math.max(0, (latest.checkUntil ?? 0) - Date.now()) + 10,
      );
      return () => clearTimeout(timer);
    }
    const fail = (message: string, changed = false) => {
      if (region.current?.contains(document.activeElement))
        region.current.focus();
      reportProblem({ message, changed });
    };
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = window.setTimeout(() => {
      controller.abort();
      fail(
        "The tool check timed out. Check the connection to " +
          device.name +
          ".",
      );
    }, 10000);
    async function load() {
      for (let attempt = 0; attempt < 7 && !signal.aborted; attempt++) {
        try {
          const next = await refresh(signal);
          if (!signal.aborted && actionCheck(next, action)) {
            update(next);
            return;
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          if (error instanceof DeviceUnavailable)
            return fail(error.message, error.changed);
          if (error instanceof HttpError && [401, 403].includes(error.code))
            return fail(
              "Access changed. Cancel and reconnect to the server.",
              true,
            );
          if (attempt > 0 || (error instanceof HttpError && error.code < 500))
            return fail("Could not reach the server. Check your connection.");
        }
        if (attempt < 6) await pause(signal, 1200);
      }
      if (!controller.signal.aborted)
        fail(
          "No tool report yet. Check for server and runner updates. You can still run the command.",
        );
    }
    void load().finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [latest, fresh, action, refresh, expiry, device.name]);
  return (
    <div ref={region} role="status" aria-atomic="false" tabIndex={-1}>
      {!report || problem ? (
        <div className="runnerCheck row wrap">
          <span className="runnerCheckStatus">
            {problem?.message || "Checking tools on " + device.name + "..."}
          </span>
          {problem && !problem.changed && (
            <button
              className="outline"
              onClick={() => {
                region.current?.focus();
                reportProblem(undefined);
                update({ ...device, check: undefined, checkUntil: undefined });
              }}
            >
              Check again
            </button>
          )}
        </div>
      ) : (
        <Report report={report} fresh={fresh} />
      )}
    </div>
  );
}
function Report({
  report,
  fresh,
}: {
  report: NonNullable<ReturnType<typeof actionCheck>>;
  fresh: boolean;
}) {
  const { issues, notes, found, tool } = report;
  return (
    <details
      className="runnerCheck"
      open={!!issues.length}
      data-warning={!fresh || !!issues.length}
      data-fresh={fresh}
    >
      <summary>
        {!fresh
          ? "Earlier check. Refreshing tools..."
          : issues.length
            ? "Check the runner setup"
            : !tool
              ? "Check the custom command"
              : tool === "git"
                ? "Found Git"
                : "Found " + tool + " and Git"}
        {fresh && !issues.length && tool && !!notes.length && " (see notes)"}
      </summary>
      {issues.map((issue) => (
        <p key={issue}>{issue}</p>
      ))}
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
      {found && <small>Found {found}.</small>}
      <small>
        Shed looked for the first tool without running the command. Tool
        versions, project dependencies, available commits and required space are
        unverified.
      </small>
    </details>
  );
}
