import { useEffect, useRef, useState } from "react";
import { onTransfer, TransferProgress, type Progress } from "./Download";
import { git } from "./native";

type Check = { stopped: boolean; stop: () => void };

export function useHistoryCheck(root: string) {
  const active = useRef<Check | undefined>(undefined);
  const [progress, report] = useState<Progress>();
  const [stopping, stop] = useState(false);
  const [problem, warn] = useState("");

  useEffect(() => {
    report(undefined);
    stop(false);
    warn("");
    return () => {
      active.current?.stop();
      active.current = undefined;
    };
  }, [root]);

  async function run<T>(request: (id: string) => Promise<T>) {
    if (active.current) throw Error("A history check is already running.");
    const id = "history-" + crypto.randomUUID();
    let started = false;
    const check: Check = {
      stopped: false,
      stop() {
        if (active.current !== check) return;
        check.stopped = true;
        stop(true);
        if (started)
          void git(root, "cancelPreview", { id }).catch(() => {
            if (active.current !== check) return;
            stop(false);
            warn(
              "Git is still checking. Shed will ignore the result. Try stopping again.",
            );
          });
      },
    };
    active.current = check;
    stop(false);
    warn("");
    report({ id, stage: "Checking the Git server", percent: null });
    let off: (() => void) | undefined;
    const cancelled = "History check stopped. Nothing pushed.";
    try {
      off = await onTransfer((event) => {
        if (active.current === check && !check.stopped && event.id === id)
          report(event);
      }).catch(() => undefined);
      if (check.stopped) throw Error(cancelled);
      started = true;
      const result = await request(id);
      if (check.stopped) throw Error(cancelled);
      return result;
    } catch (error) {
      if (check.stopped) throw Error(cancelled);
      throw error;
    } finally {
      off?.();
      if (active.current === check) {
        active.current = undefined;
        report(undefined);
      }
    }
  }

  return {
    run,
    indicator: progress && (
      <div className="downloadPanel">
        <TransferProgress
          progress={progress}
          action="Stop check"
          stopping={stopping ? "Stopping check..." : ""}
          cancel={active.current?.stop}
        />
        <small>
          {problem || "Checking history only. Large projects can take a while."}
        </small>
      </div>
    ),
  };
}
