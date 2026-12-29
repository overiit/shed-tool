import type { Shortcut } from "./play-shortcuts";
import { logTail, prepareRunCheck, type RunDetails } from "./run-report";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Workspace } from "./session";
import { powerShellScript } from "../sync/action-shell";
import { call } from "./native";
import { useChecks } from "./DevServices";
import type { CheckInput } from "./check-meta";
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
  started?: boolean;
  unknownExit?: boolean;
  shortcut?: Shortcut;
  checkProject?: string;
  finished?: number;
  launchFailed?: boolean;
  report?: RunDetails;
  origins?: string[];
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
        report={t.report}
        before={
          t.shortcut === "build" || t.shortcut === "test"
            ? () => checks.before(t)
            : undefined
        }
        started={() =>
          update((prev) =>
            prev.map((row) =>
              row.id === t.id && row.exit == null
                ? { ...row, started: true }
                : row,
            ),
          )
        }
        service={(origins) =>
          update((prev) =>
            prev.map((row) =>
              row.id === t.id && row.exit == null ? { ...row, origins } : row,
            ),
          )
        }
        saveLog={
          t.shortcut && t.shortcut !== "run"
            ? (log) => checks.attach(t, log)
            : undefined
        }
        ended={(exit, launchFailed, log, metadata) => {
          checks.finished(t.id, exit, log || "", metadata);
          t.project.changedRoots.add(t.root);
          update((prev) =>
            prev.map((row) =>
              row.id === t.id
                ? {
                    ...row,
                    exit,
                    launchFailed,
                    finished: Date.now(),
                    unknownExit: false,
                  }
                : row,
            ),
          );
        }}
      />,
      t.mount,
      t.id,
    ),
  );
  function exited(ids: Set<string>) {
    update((prev) =>
      prev.map((tab) =>
        ids.has(tab.id) && tab.exit == null
          ? { ...tab, unknownExit: true, exit: -1 }
          : tab,
      ),
    );
  }
  return { tabs, update, start, hosts, checks: checks.results, exited };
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
export async function stopTerminal({ root, id }: TerminalTab) {
  preparing.get(id)?.();
  await starting.get(id);
  await call("pty", root, "stop", { id });
}
export function Shell({
  saveLog,
  started,
  before,
  service,
  id,
  root,
  command,
  program,
  report,
  ended,
}: {
  id: string;
  root: string;
  command?: string;
  program?: Program;
  report?: RunDetails;
  service?: (origins: string[]) => void;
  saveLog?: (log: string) => void;
  started?: () => void;
  before?: () => Promise<CheckInput>;
  ended: (
    code: number,
    launchFailed?: boolean,
    log?: string,
    metadata?: CheckInput,
  ) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<Terminal | null>(null);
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
    instance.current = term;
    fit.fit();
    let stopped = false,
      finished = false,
      ready = false,
      off: (() => void) | undefined;
    let visible = false;
    let draining = false;
    let cancelled = false;
    let metadata: CheckInput | undefined;
    if (before)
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
    const tail = () => {
      const buffer = term.buffer.active;
      const lines: string[] = [];
      for (let i = Math.max(0, buffer.length - 100); i < buffer.length; i++) {
        const row = buffer.getLine(i);
        if (!row) continue;
        const text = row.translateToString(!buffer.getLine(i + 1)?.isWrapped);
        if (row.isWrapped && lines.length) lines[lines.length - 1] += text;
        else lines.push(text);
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
        origins?: string[];
        closed?: boolean;
        exit?: number;
      }>("pty", ({ payload: e }) => {
        if (e.id === id) {
          if (e.origins) service?.(e.origins);
          else if (e.closed) {
            ready = false;
            finished = true;
            draining = !!saveLog && e.exit !== 0;
            ended(e.exit ?? -1, false, draining ? tail() : "", metadata);
            term.writeln(
              "\r\nProcess exited with code " + (e.exit ?? "unknown"),
              () => {
                if (draining) {
                  draining = false;
                  saveLog?.(tail());
                  if (stopped) term.dispose();
                }
              },
            );
          } else term.write(new Uint8Array(e.data));
        }
      });
      if (stopped) {
        off();
        return;
      }
      if (before) {
        metadata = await prepareRunCheck(
          report,
          before,
          () => stopped || cancelled,
        );
        if (!metadata || stopped || cancelled) {
          if (!stopped) ended(1);
          return;
        }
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
      started?.();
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
        ended(1, true, String(e).slice(-12000), metadata);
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
      instance.current = null;
      if (!draining) term.dispose();
      void send("close").catch(() => {});
    };
  }, [id, root, command, program]);
  useEffect(() => {
    if (!report) return;
    report.read = () =>
      instance.current ? logTail(instance.current, root, command) : "";
    return () => {
      delete report.read;
    };
  }, [report, root, command]);
  return <div ref={host} className="pty" />;
}
