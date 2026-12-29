import React from "react";
import { createRoot } from "react-dom/client";
import { Workspace } from "../src/session";
import { blank, load, savedSignIn } from "../src/state";
import { Servers } from "../src/Servers";
import { remember } from "../src/hosts";
import { connectProject } from "../src/reconnect";
import { projectUrl } from "../sync/client";
import { Modal } from "../src/ui";

window.__TAURI_INTERNALS__ = {
  invoke: async (_, action) => {
    if (action.op === "remoteUrl") return window.remote || "";
    throw Error("Unexpected native request");
  },
};
window.setup = async ({ url, owner, key, projects, group }) => {
  const all = [];
  const refs = [];
  const host = { url, key, nickname: "Bo" };
  await remember(host, true);
  for (const row of projects) {
    const ws = new Workspace(
      "/work/" + row.name,
      blank(),
      () => {},
      (message) => (window.lastNotice = message),
      row.id,
    );
    const config = {
      url: projectUrl(url, row.path),
      nickname: "Ali",
      key: row.different || owner,
      projectId: row.id,
      deviceId: crypto.randomUUID(),
      shareTyping: true,
    };
    await ws.connect(config);
    if (group && !ws.p.config.serverId)
      throw Error("No verified server for " + row.name + ": " + ws.status);
    refs.push({
      id: ws.id,
      path: ws.key,
      title: row.name,
      server: url,
      projectId: row.id,
    });
    all.push(ws);
  }
  const [ws, other] = all;
  const cache = new Map(all.map((item) => [item.id, item]));
  const connections = { projects: () => refs, workspaces: cache };
  const saved = all.map((item) => ({ ...item.p.config }));
  window.pendingUpgrade = () => {
    delete ws.p.config.serverId;
  };
  window.prepareGroup = async () => {
    for (const [index, item] of all.entries()) {
      if (projects[index].different) continue;
      await window.editTask("revision-" + index, item);
      if ((await item.client.pending()) !== 2)
        throw Error("Missing file or edit");
      item.stopSync();
      await item.flush(true);
      if (projects[index].closed) cache.delete(item.id);
      if (projects[index].paused) item.disconnect();
      if (projects[index].foreign) item.p.config.serverId = crypto.randomUUID();
      if (projects[index].full)
        item.flush = async (strict) => {
          if (strict) throw Error("Disk full");
        };
    }
  };
  window.checkGroup = async () =>
    Promise.all(
      all.map(async (item, index) => {
        const config = cache.has(item.id)
          ? item.p.config
          : await savedSignIn(item.id);
        if (!config) return "paused";
        if (
          config.deviceId !== saved[index].deviceId ||
          config.queueId !== saved[index].queueId
        )
          return "changed";
        if (config.key === saved[index].key) return "unchanged";
        return config.key === key && !config.shareTyping
          ? "updated"
          : "wrong account";
      }),
    );
  window.resume = async (index) => {
    const item = all[index];
    const renewed = new Workspace(
      item.key,
      await load(item.id),
      () => {},
      () => {},
      item.id,
    );
    all[index] = renewed;
    cache.set(item.id, renewed);
    await renewed.connect(renewed.p.config, true);
  };
  window.startOriginal = () => {
    ws.stopSync();
    window.original = ws.connect(ws.p.config);
  };
  window.hasClient = () => !!ws.client;
  window.tryJob = async () => {
    try {
      await ws.send("root", {});
    } catch (e) {
      return String(e);
    }
  };
  const account = () =>
    ws.p.config?.key === owner
      ? "original"
      : ws.p.config?.key === key
        ? "member"
        : ws.p.config
          ? "new"
          : "none";
  const deviceId = ws.p.config.deviceId;
  const queueId = ws.p.config.queueId;
  window.snapshot = () => ({
    account: account(),
    otherUnchanged: other.p.config.key === owner,
    retained:
      ws.p.config?.queueId === queueId && ws.p.config?.deviceId === deviceId,
    sharesTyping: !!ws.p.config?.shareTyping,
  });
  window.editTask = async (text, workspace = ws) => {
    const file = new File([text], text + ".txt", { type: "text/plain" });
    workspace.edit({
      type: "task",
      id: text,
      title: "Review scene",
      body: text,
      attachments: [{ name: file.name, file, url: "" }],
    });
    await workspace.pending;
  };
  window.queue = async (disconnect) => {
    const client = ws.client;
    await window.editTask(disconnect ? "next" : "first");
    const queued = await client.pending();
    if (disconnect) ws.disconnect();
    else ws.stopSync();
    return queued;
  };
  window.stopSync = ws.stopSync;
  window.verifying = () => ws.verifying;
  window.recovered = async (count = 2) => {
    const entries = ws.p.entries;
    return (
      entries.length === count &&
      entries.every(
        (e) => !e.localOnly && !e.awaitingEcho && e.attachments.length === 1,
      ) &&
      (await ws.client.failed()).length === 0 &&
      (await ws.client.pending()) === 0
    );
  };
  window.rejoin = async (key) => {
    const last = ws.p.previousLink;
    await connectProject(
      ws,
      { url: last.url, key, nickname: "Bo", projectId: last.projectId },
      "settings",
      "Kitchen",
    );
  };
  window.closeClients = () => all.forEach((item) => item.stopSync());
  window.openCount = 0;
  const link = async (path, _, config, include, profile) => {
    if (window.failOpen) {
      window.failOpen = false;
      throw Error("Folder moved");
    }
    if (include || !profile) throw Error("Expected existing profile");
    const item = all.find((w) => w.id === profile && w.key === path);
    if (!item) throw Error("Unknown profile");
    await connectProject(
      item,
      config,
      "open",
      refs.find((ref) => ref.id === profile).title,
      connections,
    );
    window.openCount++;
  };
  const root = createRoot(document.querySelector("#root"));
  window.redraw = (more) =>
    root.render(
      <Modal title="Server projects" close={() => {}}>
        <Servers
          ws={group ? ws : undefined}
          recent={
            more
              ? [
                  ...refs,
                  {
                    ...refs[0],
                    id: "other",
                    path: "/work/Alternate",
                    offline: true,
                  },
                ]
              : refs
          }
          link={link}
          local={() => {}}
          openProject={async () => {
            throw Error("Opened a profile without checking the account");
          }}
        />
      </Modal>,
    );
  window.redraw(false);
};
