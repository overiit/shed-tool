import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState, useRef } from "react";
import { chooseAction } from "./confirm";
import {
  activeWork,
  type UpdateScope,
  type UpdateBlocker,
} from "./update-work";
import { APP_VERSION } from "../sync/version";

type Release = { version: string; available: boolean; size: number };
function request(op: string, version?: string) {
  return invoke<Release>("request", {
    root: ".",
    service: "updates",
    op,
    args: { version },
  });
}
export function useUpdates() {
  const cancelled = useRef(false);
  const [auto, setAuto] = useState(
      localStorage.getItem("autoUpdates") !== "off",
    ),
    [release, set] = useState<Release>(),
    [error, fail] = useState(""),
    [busy, start] = useState(""),
    [progress, tick] = useState(0);
  async function check() {
    start("Checking GitHub");
    fail("");
    try {
      set(await request("check"));
      localStorage.setItem("checkedAt", String(Date.now()));
    } catch (e) {
      localStorage.setItem("checkedAt", String(Date.now() - 21600000 + 900000));
      fail("Could not check for updates. " + String(e));
    } finally {
      start("");
    }
  }
  const initial = useRef(true);
  useEffect(() => {
    if (!auto || !isTauri() || busy) return;
    const timer = setTimeout(
      () => {
        initial.current = false;
        void check();
      },
      initial.current
        ? 1500
        : Math.max(
            1500,
            Number(localStorage.getItem("checkedAt") || 0) +
              21600000 -
              Date.now(),
          ),
    );
    return () => clearTimeout(timer);
  }, [auto, busy]);
  async function install(prepare: () => Promise<void>) {
    if (!release?.available || busy) return;
    cancelled.current = false;
    start("Downloading update");
    fail("");
    tick(0);
    try {
      await prepare();
      if (cancelled.current) throw Error("Download cancelled");
      const stop = await listen<number>("update-progress", (e) =>
        tick(e.payload),
      );
      try {
        if (cancelled.current) throw Error("Download cancelled");
        await request("download", release.version);
        if (cancelled.current) throw Error("Download cancelled");
      } finally {
        stop();
      }
      start("Installing update");
      await prepare();
      await request("install", release.version);
    } catch (e) {
      fail(String(e));
      start("");
    }
  }
  return {
    auto,
    release,
    error,
    busy,
    progress,
    install,
    cancel() {
      cancelled.current = true;
      void request("cancel").catch((e) => fail(String(e)));
    },
    check,
    toggle() {
      localStorage.setItem("autoUpdates", auto ? "off" : "on");
      setAuto(!auto);
    },
  };
}
export function Installing({
  state,
}: {
  state: ReturnType<typeof useUpdates>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (
      state.busy === "Downloading update" ||
      state.busy === "Installing update"
    )
      ref.current?.showModal();
    else ref.current?.close();
  }, [state.busy]);
  return (
    <dialog
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onCancel={(e) => e.preventDefault()}
      aria-label="Updating Shed"
    >
      <h2>{state.busy}</h2>
      <progress max={100} value={state.progress} /> {state.progress}%
      {state.busy === "Downloading update" && (
        <button onClick={state.cancel}>Cancel download</button>
      )}
    </dialog>
  );
}
export function Updates({
  state,
  prepare,
  scope,
}: {
  state: ReturnType<typeof useUpdates>;
  prepare: () => Promise<void>;
  scope: UpdateScope;
}) {
  const { auto, release, error, busy, progress, install, check, toggle } =
    state;
  const [rows, setRows] = useState<UpdateBlocker[]>([]);
  const [problem, warn] = useState("");
  const [actions, acting] = useState<string[]>([]);
  const [stopError, stopFailed] = useState<{ id: string; text: string }>();
  const [checking, setChecking] = useState(true);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const generation = useRef(0);
  async function inspect() {
    const current = scopeRef.current;
    const sequence = ++generation.current;
    try {
      const latest = await activeWork(current);
      if (sequence === generation.current) {
        setRows(latest);
        stopFailed((error) =>
          error && latest.some((row) => row.id === error.id)
            ? error
            : undefined,
        );
        warn("");
      }
      return latest;
    } catch (e) {
      if (sequence === generation.current) warn(String(e));
      throw e;
    } finally {
      if (sequence === generation.current) setChecking(false);
    }
  }
  useEffect(() => {
    if (!release?.available || busy) return;
    let timer: number;
    let disposed = false;
    const poll = async () => {
      await inspect().catch(() => {});
      if (!disposed) timer = window.setTimeout(poll, 2000);
    };
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      generation.current++;
    };
  }, [release?.available, busy]);
  async function ready() {
    const check = async () => {
      if ((await inspect()).length)
        throw Error(
          "Active work in Shed paused this update. Review the list below and try again.",
        );
    };
    await check();
    await prepare();
    await check();
  }
  async function resolve(row: UpdateBlocker) {
    if (!row.run || !row.action || actions.includes(row.id)) return;
    acting((prev) => [...prev, row.id]);
    stopFailed(undefined);
    try {
      if (
        row.warning &&
        (await chooseAction(
          row.action + "?",
          row.title + " (" + row.location + "). " + row.warning,
          row.action,
        )) !== "accept"
      )
        return;
      await row.run();
      await inspect().catch(() => {});
    } catch (e) {
      stopFailed({ id: row.id, text: row.title + ": " + String(e) });
    } finally {
      acting((prev) => prev.filter((id) => id !== row.id));
    }
  }
  return (
    <section>
      <h2>Shed {APP_VERSION}</h2>
      <p>Yard (useyard.app)</p>
      <label className="row">
        <input type="checkbox" checked={auto} onChange={toggle} />
        Check GitHub for updates every six hours
      </label>
      <p>
        Updates include the desktop app, command line tools, sync server and
        runner.
      </p>
      {error && <p role="alert">{error}</p>}
      {busy ? (
        <p role="status">
          {busy}
          {busy.startsWith("Downloading") && " " + progress + "%"}
        </p>
      ) : (
        <>
          {release?.available ? (
            <>
              <h3>Version {release.version} is available</h3>
              <p>
                Shed verifies the download and restarts. The update installs for
                your user account. Portable copies stay in place.
              </p>
              {rows.length > 0 && (
                <div className="updateWork">
                  <strong>Active in Shed</strong>
                  <p>
                    Wait for this work to finish or stop it here. Agents started
                    outside Shed are not affected.
                  </p>
                  {rows.map((row) => (
                    <div className="prefLine" key={row.id}>
                      <div className="grow">
                        <strong>{row.title}</strong>
                        <small>{row.location}</small>
                      </div>
                      <button
                        className="outline"
                        type="button"
                        disabled={actions.includes(row.id) || !row.run}
                        onClick={() => resolve(row)}
                      >
                        {actions.includes(row.id) ? "Stopping..." : row.action}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {problem && <p role="alert">{problem}</p>}
              {stopError && <p role="alert">{stopError.text}</p>}
              <button
                className="primary"
                disabled={checking || !!rows.length || !!problem}
                onClick={() => install(ready)}
              >
                Install and restart ({Math.ceil(release.size / 1048576)} MB)
              </button>
            </>
          ) : (
            release && !error && <p>You're up to date.</p>
          )}
          <button className="outline" onClick={check}>
            Check for updates
          </button>
        </>
      )}
    </section>
  );
}
