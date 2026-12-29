import React from "react";
import { createRoot } from "react-dom/client";
import { Workspace } from "../src/session";
import { blank } from "../src/state";
import { Servers } from "../src/Servers";
import { remember } from "../src/hosts";
import { connectProject } from "../src/reconnect";
import { projectUrl } from "../sync/client";
import { Modal } from "../src/ui";

window.__TAURI_INTERNALS__ = {
  invoke: async (_, action) => {
    if (action.op === "remoteUrl") return "";
    throw Error("Unexpected native request");
  },
};
window.setup = async ({ url, owner, key, projects }) => {
  const all = [];
  const refs = [];
  const host = { url, key, nickname: "Bo" };
  await remember(host, true);
  for (const row of projects) {
    const ws = new Workspace(
      "/work/" + row.name,
      blank(),
      () => {},
      () => {},
      row.id,
    );
    const config = {
      url: projectUrl(url, row.path),
      nickname: "Ali",
      key: owner,
      projectId: row.id,
      deviceId: crypto.randomUUID(),
      shareTyping: true,
    };
    await ws.connect(config);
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
  window.editTask = async (text) => {
    const file = new File([text], text + ".txt", { type: "text/plain" });
    ws.edit({
      type: "task",
      id: text,
      title: "Review scene",
      body: text,
      attachments: [{ name: file.name, file, url: "" }],
    });
    await ws.pending;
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
    );
    window.openCount++;
  };
  const root = createRoot(document.querySelector("#root"));
  window.redraw = (more) =>
    root.render(
      <Modal title="Server projects" close={() => {}}>
        <Servers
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
