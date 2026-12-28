import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { call } from "./native";
import { uuid } from "./state";
export function Shell({ root, command }: { root: string; command?: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = uuid(),
      node = host.current!,
      term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        fontFamily: "geist-mono,monospace",
        theme: { background: "#191918" },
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
    const obs = new ResizeObserver(() => {
      if (node.clientWidth > 0 && ready) fit.fit();
    });
    obs.observe(node);
    const fail = (e: unknown) => term.writeln(String(e));
    async function start() {
      off = await listen<{ id: string; data: number[]; closed?: boolean }>(
        "pty",
        ({ payload: e }) => {
          if (e.id === id) {
            if (e.closed) term.writeln("\r\nSession ended.");
            else term.write(new Uint8Array(e.data));
          }
        },
      );
      if (stopped) {
        off();
        return;
      }
      await send("start", { cols: term.cols, rows: term.rows });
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
    start().catch(fail);
    return () => {
      stopped = true;
      off?.();
      obs.disconnect();
      term.dispose();
      if (ready) void send("close");
    };
  }, [root, command]);
  return <div ref={host} className="pty" />;
}
