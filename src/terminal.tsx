import { prepareReview } from "./feedback";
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
  name: "runner" | "sync" | "play" | "editor" | "auth" | "preview";
  args: string[];
  engine?: string;
  temporarySaves?: boolean;
};
export type PrimaryRun = {
  shared?: boolean;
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
  review?: ReturnType<typeof prepareReview>;
  name?: string;
  exit?: number;
  stopped?: boolean;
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
    const review = tab.preview && prepareReview(project, tab.preview);
    update((prev) => [...prev, { ...tab, project, mount, review }]);
  };
  const hosts = tabs.map((t) =>
    createPortal(
      <Shell
        id={t.id}
        root={t.root}
        command={t.cmd}
        program={t.program}
        report={t.report}
        preview={t.preview}
        onStarted={t.review?.started}
        before={
          t.shortcut === "build" || t.shortcut === "test"
            ? () => checks.before(t)
            : undefined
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
        ended={(exit, launchFailed, log, metadata, stopped) => {
          t.review?.exited(exit, stopped);
          if (!stopped) checks.finished(t.id, exit, log || "", metadata);
          t.project.changedRoots.add(t.root);
          update((prev) =>
            prev.map((row) =>
              row.id === t.id
                ? {
                    ...row,
                    exit,
                    launchFailed,
                    stopped: stopped ?? row.stopped,
                    finished: Date.now(),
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
const preparing = new Map<string, () => void>();
export async function stopTerminal({ root, id, preview }: TerminalTab) {
  preparing.get(id)?.();
  if (!preview) await starting.get(id);
  await call("pty", root, "stop", { id });
}
export function Shell({
  onStarted,
  saveLog,
  before,
  service,
  id,
  root,
  command,
  program,
  report,
  preview,
  ended,
}: {
  id: string;
  root: string;
  command?: string;
  program?: Program;
  report?: RunDetails;
  preview?: PrimaryRun;
  onStarted?: () => void;
  service?: (origins: string[]) => void;
  saveLog?: (log: string) => void;
  before?: () => Promise<CheckInput>;
  ended: (
    code: number,
    launchFailed?: boolean,
    log?: string,
    metadata?: CheckInput,
    stopped?: boolean,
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
    if (preview || before)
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
        stopped?: boolean;
        warning?: string;
        exit?: number;
      }>("pty", ({ payload: e }) => {
        if (e.id === id) {
          if (e.origins) service?.(e.origins);
          else if (e.closed) {
            if (e.warning) term.writeln("\r\n" + e.warning);
            ready = false;
            finished = true;
            draining = !!saveLog && !e.stopped && e.exit !== 0;
            ended(
              e.exit ?? -1,
              false,
              draining ? tail() : "",
              metadata,
              e.stopped,
            );
            term.writeln(
              e.stopped
                ? "\r\nStopped by you."
                : "\r\nProcess exited with code " + (e.exit ?? "unknown"),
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
      if (program?.temporarySaves)
        term.writeln(
          "Requested a temporary Godot user:// folder. Engine wrappers may override this setting. Cloud saves, custom paths and preparation commands can still affect your data.",
        );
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
      if (onStarted && !cancelled && (!initial || !finished)) {
        if (initial) await send("input", { data: initial });
        if (!cancelled && !stopped) onStarted();
      }
      if (finished || stopped) return;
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
      if (initial && !onStarted) write(initial);
    }
    const pending = start()
      .catch((e) => {
        if (stopped) return;
        if (preview) void send("close").catch(() => {});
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
  }, [id, root, command, program, preview]);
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
