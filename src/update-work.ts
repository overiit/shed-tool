import { call, leaf } from "./native";
import { projectName, recent } from "./projects";
import type { Workspace } from "./session";
import type { TerminalTab } from "./terminal";

export type UpdateScope = {
  projects: () => Workspace[];
  tabs: () => TerminalTab[];
  stop: (tab: TerminalTab) => Promise<void>;
  exited: (ids: Set<string>) => void;
  host: () => void;
};

export type UpdateBlocker = {
  id: string;
  title: string;
  location: string;
  action?: string;
  warning?: string;
  run?: () => Promise<void> | void;
};

export async function activeWork(scope: UpdateScope) {
  const snapshot = scope
    .tabs()
    .filter((tab) => tab.started && tab.exit == null);
  const [ids, server] = await Promise.all([
    call<string[]>("pty", ".", "active"),
    call("host", "", "status"),
  ]);
  if (!Array.isArray(ids))
    throw Error("Shed could not check its terminals. Try again.");
  const active = new Set(ids);
  const missing = new Set(
    snapshot.filter((t) => !active.has(t.id)).map((t) => t.id),
  );
  if (missing.size) scope.exited(missing);
  const names = new Map(recent().map((ref) => [ref.id, projectName(ref)]));
  const location = (project: Workspace, workspace: string) =>
    [names.get(project.id) || leaf(project.key), workspace].join(" / ");
  const rows: UpdateBlocker[] = [];
  for (const project of scope.projects()) {
    for (const [root, job] of project.jobs) {
      const chat = project.p.chats.find((c) => c.id === job.message.thread);
      const runner = job.remote?.device.name;
      rows.push({
        id: "job:" + job.message.id,
        title:
          job.remote?.action || chat?.title || job.message.author || "Agent",
        location:
          location(project, job.message.branch || leaf(root)) +
          " / " +
          (runner || job.message.author || "Agent"),
        action: job.remote?.terminal
          ? "Finishing..."
          : job.stop
            ? "Retry stop"
            : "Stop job",
        warning:
          "Work in progress may be incomplete. Changes already made will stay in the workspace.",
        run: job.remote?.terminal
          ? undefined
          : async () => {
              if (project.jobs.get(root) === job) await project.stop(root);
            },
      });
    }
  }
  const tabs = scope.tabs();
  for (const [i, t] of tabs.entries()) {
    if (t.exit != null || missing.has(t.id)) continue;
    const shell = !t.cmd && !t.program;
    const number = tabs
      .slice(0, i + 1)
      .filter((x) => x.project === t.project && x.root === t.root).length;
    rows.push({
      id: "tab:" + t.id,
      title: t.name || (shell ? "Shell " + number : "Terminal " + number),
      location:
        location(t.project, leaf(t.root)) +
        " / " +
        (t.started ? "Terminal" : "Opening terminal"),
      action: t.stopped
        ? "Stopping..."
        : shell
          ? "Close shell"
          : "Stop terminal",
      warning:
        t.program?.name === "editor"
          ? "Save your work in the editor first. Unsaved changes will be lost."
          : "This stops the terminal and any processes it started. Save any unsaved work first.",
      run: t.stopped
        ? undefined
        : async () => {
            const tab = scope
              .tabs()
              .find(
                (x) =>
                  x.id === t.id &&
                  x.project === t.project &&
                  x.exit == null &&
                  !x.stopped,
              );
            if (tab) await scope.stop(tab);
          },
    });
  }
  for (const id of active) {
    if (tabs.some((tab) => tab.id === id)) continue;
    rows.push({
      id: "tab:" + id,
      title: "Shed terminal without an open tab / " + id.slice(-6),
      location: "This computer",
      action: "Stop session",
      warning:
        "This session has no visible tab. It may still be running a command or editor. Stopping it will discard any unsaved work.",
      run: async () => {
        if (!scope.tabs().some((tab) => tab.id === id))
          await call("pty", ".", "stop", { id });
      },
    });
  }
  if (server)
    rows.push({
      id: "host",
      title: "Private server",
      location: "This computer",
      action: "Open Host sync",
      run: scope.host,
    });
  return rows;
}
