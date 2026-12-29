import type { Shortcut } from "./play-shortcuts";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Workspace } from "./session";
import { powerShellScript } from "../sync/action-shell";
import { call } from "./native";
import { useChecks } from "./DevServices";
export type Program = {
  name: "runner" | "sync" | "play" | "editor" | "auth";
  args: string[];
  engine?: string;
};
export type TerminalTab = {
  project: Workspace;
  mount: HTMLDivElement;
  id: string;
  root: string;
  cmd?: string;
  program?: Program;
  name?: string;
  exit?: number;
  stopped?: boolean;
  shortcut?: Shortcut;
  finished?: number;
  launchFailed?: boolean;
  origin?: string;
};
export function useTerminalPool() {
  const [tabs, update] = useState<TerminalTab[]>([]);
  const checks = useChecks(tabs);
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
        service={(origin) =>
          update((prev) =>
            prev.map((row) =>
              row.id === t.id && row.exit == null ? { ...row, origin } : row,
            ),
          )
        }
        ended={(exit, launchFailed, log) => {
          checks.finished(t.id, exit, log || "");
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
  return { tabs, update, start, hosts, checks: checks.results };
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
export async function stopTerminal({ root, id }: TerminalTab) {
  await starting.get(id);
  await call("pty", root, "stop", { id });
}
export function Shell({
  service,
  id,
  root,
  command,
  program,
  ended,
}: {
  id: string;
  root: string;
  command?: string;
  program?: Program;
  service?: (origin: string) => void;
  ended: (code: number, launchFailed?: boolean, log?: string) => void;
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
    const tail = () => {
      const buffer = term.buffer.active;
      const lines: string[] = [];
      for (let i = Math.max(0, buffer.length - 100); i < buffer.length; i++) {
        const row = buffer.getLine(i);
        if (!row) continue;
        if (row.isWrapped && lines.length)
          lines[lines.length - 1] += row.translateToString(true);
        else lines.push(row.translateToString(true));
      }
      if (lines[0]?.startsWith("Microsoft Windows") && command) {
        const prompt = lines.findIndex((line) =>
          line.endsWith(">" + command.trimEnd() + " & exit"),
        );
        if (prompt >= 0) lines.splice(0, prompt + 1);
      }
      return lines.join("\n").trim().slice(-12000);
    };
    async function start() {
      off = await listen<{
        id: string;
        data: number[];
        origin?: string;
        closed?: boolean;
        exit?: number;
      }>("pty", ({ payload: e }) => {
        if (e.id === id) {
          if (e.origin) service?.(e.origin);
          else if (e.closed) {
            ready = false;
            finished = true;
            term.writeln(
              "\r\nProcess exited with code " + (e.exit ?? "unknown"),
              () => {
                if (!stopped)
                  ended(e.exit ?? 1, false, e.exit === 0 ? "" : tail());
              },
            );
          } else term.write(new Uint8Array(e.data));
        }
      });
      if (stopped) {
        off();
        return;
      }
      const { initial } = await send("start", {
        program,
        command,
        script: powerShellScript(command),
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
        fail(e);
        ended(1, true, String(e).slice(-12000));
      })
      .finally(() => {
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
  }, [id, root, command, program]);
  return <div ref={host} className="pty" />;
}
