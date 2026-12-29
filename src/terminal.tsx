import type { Shortcut } from "./play-shortcuts";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Workspace } from "./session";
import { powerShellScript } from "../sync/action-shell";
import { call } from "./native";
export type Program = {
  name: "runner" | "sync" | "play" | "editor" | "auth" | "preview";
  args: string[];
  engine?: string;
};
export type PrimaryRun = {
  branch: string;
  sha: string;
  tracking?: string;
  remote: boolean;
  approved: true;
  prepare?: string;
  pin?: boolean;
};
export type TerminalTab = {
  project: Workspace;
  mount: HTMLDivElement;
  id: string;
  root: string;
  cmd?: string;
  program?: Program;
  preview?: PrimaryRun;
  name?: string;
  exit?: number;
  stopped?: boolean;
  shortcut?: Shortcut;
  finished?: number;
  launchFailed?: boolean;
};
export function useTerminalPool() {
  const [tabs, update] = useState<TerminalTab[]>([]);
  const start = (
    project: Workspace,
    tab: Omit<TerminalTab, "project" | "mount">,
  ) => {
    const mount = document.createElement("div");
    mount.style.display = "contents";
    update((prev) => [...prev, { ...tab, project, mount }]);
  };
  const hosts = tabs.map((t) =>
    createPortal(
      <Shell
        id={t.id}
        root={t.root}
        command={t.cmd}
        program={t.program}
        preview={t.preview}
        ended={(exit, launchFailed) => {
          t.project.changedRoots.add(t.root);
          update((prev) =>
            prev.map((row) =>
              row.id === t.id
                ? { ...row, exit, launchFailed, finished: Date.now() }
                : row,
            ),
          );
        }}
      />,
      t.mount,
      t.id,
    ),
  );
  return { tabs, update, start, hosts };
}
export function TerminalDock({ mount }: { mount: HTMLDivElement }) {
  return (
    <div
      style={{ display: "contents" }}
      ref={(node) => {
        if (node && !node.contains(mount)) node.append(mount);
      }}
    />
  );
}
const starting = new Map<string, Promise<void>>();
const preparing = new Map<string, () => void>();
export async function stopTerminal({ root, id, preview }: TerminalTab) {
  if (preview) preparing.get(id)?.();
  else await starting.get(id);
  await call("pty", root, "stop", { id });
}
export function Shell({
  id,
  root,
  command,
  program,
  preview,
  ended,
}: {
  id: string;
  root: string;
  command?: string;
  program?: Program;
  preview?: PrimaryRun;
  ended: (code: number, launchFailed?: boolean) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current!,
      term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        fontFamily: "geist-mono,monospace",
        scrollback: 12000,
        theme: {
          background: "#191918",
          foreground: "#dfdfd9",
          cyan: "#75c7cf",
          green: "#9ec88c",
          red: "#f28c85",
          yellow: "#f3c679",
          blue: "#89afe8",
          magenta: "#cf9ae4",
        },
      }),
      fit = new FitAddon();
    const send = (op: string, data = {}) =>
      call("pty", root, op, { id, ...data });
    term.loadAddon(fit);
    term.open(node);
    fit.fit();
    let stopped = false,
      finished = false,
      ready = false,
      off: (() => void) | undefined;
    let visible = false;
    let cancelled = false;
    if (preview)
      preparing.set(id, () => {
        cancelled = true;
      });
    const obs = new ResizeObserver(() => {
      const shown = node.clientWidth > 0;
      if (shown && ready) {
        fit.fit();
        if (!visible) term.focus();
      }
      visible = shown;
    });
    obs.observe(node);
    const fail = (e: unknown) => term.writeln(String(e));
    async function start() {
      off = await listen<{
        id: string;
        data: number[];
        closed?: boolean;
        warning?: string;
        exit?: number;
      }>("pty", ({ payload: e }) => {
        if (e.id === id) {
          if (e.closed) {
            if (e.warning) term.writeln("\r\n" + e.warning);
            ready = false;
            finished = true;
            term.writeln(
              "\r\nProcess exited with code " + (e.exit ?? "unknown"),
            );
            ended(e.exit ?? 1);
          } else term.write(new Uint8Array(e.data));
        }
      });
      if (stopped) {
        off();
        return;
      }
      if (preview) {
        term.writeln(
          "Preparing a temporary copy of " + preview.sha.slice(0, 10) + "...",
        );
        await send("reservePreview");
        if (stopped || cancelled) {
          await send("close");
          if (!stopped) ended(1);
          return;
        }
      }
      const { initial } = await send("start", {
        program,
        preview,
        command,
        script: powerShellScript(preview?.prepare || command),
        cols: term.cols,
        rows: term.rows,
      });
      if (stopped) {
        await send("close");
        return;
      }
      if (finished) return;
      ready = true;
      let input = Promise.resolve();
      function write(data: string) {
        input = input
          .then(async () => {
            if (ready && !stopped) await send("input", { data });
          })
          .catch(fail);
      }
      term.onData(write);
      term.onResize((size) => {
        if (ready) void send("resize", size).catch(fail);
      });
      if (node.clientWidth > 0) term.focus();
      if (initial) write(initial);
    }
    const pending = start()
      .catch((e) => {
        if (stopped) return;
        if (preview) void send("close").catch(() => {});
        fail(e);
        ended(1, true);
      })
      .finally(() => {
        preparing.delete(id);
        if (starting.get(id) === pending) starting.delete(id);
      });
    starting.set(id, pending);
    return () => {
      stopped = true;
      off?.();
      obs.disconnect();
      term.dispose();
      void send("close").catch(() => {});
    };
  }, [id, root, command, program, preview]);
  return <div ref={host} className="pty" />;
}
