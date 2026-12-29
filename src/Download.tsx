import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { git, leaf } from "./native";

export type Progress = { id: string; stage: string; percent: number | null };
export const onTransfer = (receive: (progress: Progress) => void) =>
  listen<Progress>("clone-progress", ({ payload }) => receive(payload));
export function downloadFolder(parent: string, remote: string) {
  const name = leaf(remote.trim()).replace(/\.git$/i, "");
  return (
    parent +
    "/" +
    (/^[\w.-][\w .-]*$/.test(name) && !name.endsWith(".") ? name : "checkout")
  );
}

export function useDownload(path: string, shown: boolean) {
  const active = useRef<{ id: string; stop: () => void } | undefined>(
    undefined,
  );
  const [progress, report] = useState<Progress>();
  const [space, free] = useState<number>();
  const [stopping, stop] = useState(false);
  const [error, warn] = useState("");
  const destination = path.trim();
  useEffect(() => {
    free(undefined);
    if (!shown || !destination) return;
    let current = true;
    const update = () =>
      git<number>(destination, "cloneSpace")
        .then((value) => {
          if (current) free(value);
        })
        .catch(() => {
          if (current) free(undefined);
        });
    const timer = setTimeout(update, 350);
    const monitor = progress ? setInterval(update, 5000) : undefined;
    return () => {
      current = false;
      clearTimeout(timer);
      clearInterval(monitor);
    };
  }, [destination, shown, !!progress]);
  useEffect(
    () => () => {
      active.current?.stop();
      active.current = undefined;
    },
    [],
  );
  async function download(root: string, url: string) {
    if (active.current) throw Error("A download is already running.");
    const id = crypto.randomUUID();
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      void git<boolean>(root, "cancelClone", { id }).catch(() => {
        if (active.current?.id === id) {
          cancelled = false;
          stop(false);
          warn("Could not stop the download. Try again.");
        }
      });
    };
    active.current = { id, stop: cancel };
    stop(false);
    warn("");
    report({ id, stage: "Starting download", percent: null });
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await onTransfer((payload) => {
        if (payload.id !== id) return;
        if (cancelled) {
          if (payload.stage === "Connecting to Git") cancel();
        } else report(payload);
      });
      if (cancelled) throw Error("Download cancelled.");
      await git(root, "download", { url, id });
      if (active.current?.id !== id || cancelled)
        throw Error(
          "Download finished before it could be stopped. Open the saved folder to continue.",
        );
    } finally {
      unlisten?.();
      if (active.current?.id === id) {
        active.current = undefined;
        report(undefined);
        stop(false);
      }
    }
  }
  const indicator = shown && (
    <div className="downloadPanel">
      {progress ? (
        <>
          <div className="row">
            <strong className="grow" role="status">
              {stopping ? "Stopping download..." : progress.stage}
              {!stopping && progress.percent !== null
                ? " " + progress.percent + "%"
                : ""}
            </strong>
            <button
              type="button"
              className="outline"
              disabled={stopping || progress.stage === "Finishing download"}
              onClick={() => {
                stop(true);
                active.current?.stop();
              }}
            >
              Cancel download
            </button>
          </div>
          <progress
            max={100}
            value={progress.percent ?? undefined}
            aria-label={progress.stage}
          />
        </>
      ) : (
        <small>Choose a new folder name inside an existing folder.</small>
      )}
      {space !== undefined && (
        <small>
          {(space / 1024 ** 3).toLocaleString(undefined, {
            maximumFractionDigits: 1,
          })}{" "}
          GiB free
        </small>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
  return { download, indicator, active: !!progress };
}
