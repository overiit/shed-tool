import { RunnerCheck } from "./RunnerCheck";
import { useState } from "react";
import { chooseAction } from "./confirm";
import { git } from "./native";
import { checkDevice, DeviceUnavailable, deviceOS } from "./runner-client";
import type { Workspace } from "./session";
import type { Device } from "../sync/runner-api";

type Change = { status: string; path: string };
const labels: Record<string, string> = {
  A: "Added",
  D: "Deleted",
  M: "Edited",
  T: "Type changed",
};

function Files({ changes }: { changes: Change[] }) {
  const [limit, more] = useState(40);
  if (!changes.length) return <strong>Committed files only</strong>;
  return (
    <section>
      <strong>
        {changes.length.toLocaleString()}{" "}
        {changes.length === 1 ? "saved change" : "saved changes"} included
      </strong>
      <ul>
        {changes.slice(0, limit).map(({ status, path }) => (
          <li key={path}>
            <small>{labels[status] || status}</small>
            <bdi>{path}</bdi>
          </li>
        ))}
      </ul>
      {changes.length > limit && (
        <button className="outline" onClick={() => more((n) => n + 40)}>
          Show more files
        </button>
      )}
    </section>
  );
}

export async function reviewAction(
  ws: Workspace,
  root: string,
  device: Device,
  action: string,
) {
  const client = ws.client;
  const connected = () => {
    if (!client || client !== ws.client)
      throw new DeviceUnavailable(
        "Server changed. Cancel and select the command again.",
        true,
      );
    return client;
  };
  connected();
  const { head, tree, changes } = await git<{
    head: string;
    tree: string;
    changes: Change[];
  }>(root, "runnerSnapshot", { review: true });
  if (!head || !tree || !Array.isArray(changes))
    throw Error("Update Shed to review the workspace before sending it.");
  const zip = device.builds?.includes(action);
  const refresh = async (signal: AbortSignal) => {
    const updated = await checkDevice(
      connected().config,
      device,
      action,
      signal,
    );
    connected();
    return updated;
  };
  const answer = await chooseAction(
    "Review runner command",
    <div className="runnerReview">
      <div>
        <strong>
          {action} on {device.name}
        </strong>
        <small>
          {deviceOS(device.platform)} / Device ID {device.id}
        </small>
      </div>
      <p>
        The computer runs its own saved command with this name. Only use a
        trusted device.
      </p>
      <RunnerCheck device={device} action={action} refresh={refresh} />
      <div>
        Commit <code>{head}</code>
      </div>
      <Files changes={changes} />
      <p>
        Your saved changes go through the sync server. Untracked ignored files
        and unsaved editor text stay here. Returned edits apply after a
        checkpoint.
      </p>
      <small>
        {zip
          ? "A private ZIP will be available in Recent builds for up to 24 hours. No public link is created."
          : "Only changes and logs will return. Ignored build files will be removed."}
      </small>
    </div>,
    "Run once",
  );
  if (answer !== "accept") return;
  return { ...device, review: { head, tree, count: changes.length } };
}
