import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { call } from "./native";
import { uuid } from "./state";
export type Program = {
  name: "runner" | "sync" | "play" | "editor" | "auth";
  args: string[];
  engine?: string;
};
export type TerminalTab = {
  id: string;
  root: string;
  cmd?: string;
  program?: Program;
  name?: string;
  exit?: number;
};
export function Shell({
  root,
  command,
  program,
  ended,
}: {
  root: string;
  command?: string;
  program?: Program;
  ended: (code: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = uuid(),
      node = host.current!,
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
    async function start() {
      off = await listen<{
        id: string;
        data: number[];
        closed?: boolean;
        exit?: number;
      }>("pty", ({ payload: e }) => {
        if (e.id === id) {
          if (e.closed) {
            ready = false;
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
      await send("start", { program, cols: term.cols, rows: term.rows });
      if (stopped) {
        await send("close");
        return;
      }
      ready = true;
      let input = Promise.resolve();
      function write(data: string) {
        input = input
          .then(async () => {
            if (!stopped) await send("input", { data });
          })
          .catch(fail);
      }
      term.onData(write);
      term.onResize((size) => void send("resize", size).catch(fail));
      term.focus();
      if (command) write(command + "\r");
    }
    start().catch((e) => {
      fail(e);
      ended(1);
    });
    return () => {
      stopped = true;
      off?.();
      obs.disconnect();
      term.dispose();
      void send("close").catch(() => {});
    };
  }, [root, command, program]);
  return <div ref={host} className="pty" />;
}
