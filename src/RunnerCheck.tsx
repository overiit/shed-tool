import { useEffect, useState } from "react";
import type { Device } from "../sync/runner-api";
import { validCheck } from "../sync/runner-check";

export function actionCheck(device: Device, action: string, review = false) {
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
    (!review && Date.now() >= checkUntil) ||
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
  return { issues, notes, found };
}
export function RunnerCheck({
  device,
  action,
}: {
  device: Device;
  action: string;
}) {
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!device.checkUntil) return;
    const timer = window.setTimeout(
      () => refresh((n) => n + 1),
      Math.max(0, device.checkUntil - Date.now()) + 10,
    );
    return () => window.clearTimeout(timer);
  }, [device.checkUntil]);
  const report = actionCheck(device, action, true);
  const stale = Date.now() >= (device.checkUntil ?? 0);
  if (!report)
    return (
      <small>
        Setup check unavailable. Refresh Runners or check the tools on that
        device before running.
      </small>
    );
  const { issues, notes, found } = report;
  return (
    <details
      className="runnerCheck"
      open={!!issues.length}
      data-warning={stale || !!issues.length}
    >
      <summary>
        {stale
          ? "Earlier check, setup may have changed"
          : issues.length
            ? "Check the runner setup"
            : notes.length
              ? "Some requirements could not be checked"
              : "Basic tools found"}
      </summary>
      {stale && (
        <small>
          Reopen this review for a new check. The results below are from the
          earlier connection.
        </small>
      )}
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
