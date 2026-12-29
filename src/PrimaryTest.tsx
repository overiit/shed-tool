import { useEffect, useRef, useState } from "react";
import { Download, Play, GitBranch } from "lucide-react";
import { onTransfer, type Progress } from "./Download";
import { call, git } from "./native";
import { confirmAction } from "./confirm";
import type { PrimaryRun, Program } from "./terminal";

type Tip = {
  sha: string;
  title: string;
  date: string;
  projects: string[];
  missing: number;
  size: number;
};
type Info = {
  local: Tip;
  remote?: Tip;
  tracking?: string;
  relation?: string;
  address?: string | null;
};
export const previewTitle = "Test primary version";

function DownloadStatus({
  assets,
  progress,
}: {
  assets: boolean;
  progress?: Progress;
}) {
  const [seconds, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="downloadPanel">
      <strong role="status">
        {progress?.stage ||
          (assets
            ? "Downloading Git LFS assets"
            : "Downloading pushed version")}
        {progress?.percent != null && " " + progress.percent + "%"}
      </strong>
      <progress
        aria-label="Download progress"
        max={100}
        value={progress?.percent ?? undefined}
      />
      <small>
        {seconds}s elapsed
        {progress?.stage !== "Checking project files" &&
          (assets
            ? " / 30 min limit"
            : " / Stops after 10 min without Git activity or 4 hours total")}
      </small>
    </div>
  );
}

function EngineCheck({ engine, root }: { engine: string; root: string }) {
  const [busy, checking] = useState(false);
  const [status, report] = useState("");
  async function check() {
    if (
      !(await confirmAction(
        "Run this trusted executable with --version and look for installed export templates? This will not launch the game.\n\n" +
          engine,
      ))
    )
      return;
    checking(true);
    try {
      const result = await call<{
        version: string;
        import: boolean;
        templates: boolean;
      }>("pty", root, "checkEngine", { engine, approved: true });
      report(
        "Godot " +
          result.version +
          ". " +
          (result.import
            ? "Project compatibility is checked at launch."
            : "Automatic import requires Godot 4.1 or later.") +
          (result.templates
            ? " Export template files found in your normal setup."
            : " No export templates found in the default folder. Only needed to export a build."),
      );
    } catch (e) {
      report(String(e));
    } finally {
      checking(false);
    }
  }
  return (
    <div>
      <div className="row">
        <small className="grow">{engine}</small>
        <button className="outline" disabled={busy} onClick={check}>
          {busy ? "Checking..." : "Check engine"}
        </button>
      </div>
      {status && <small role="status">{status}</small>}
    </div>
  );
}

export function PrimaryTest({
  root,
  branch,
  shared,
  expected,
  engine,
  run,
  prepare,
  start,
  open,
  close,
  refresh,
}: {
  root: string;
  branch: string;
  shared?: import("./SharedWorkspaces").Report[];
  expected?: string;
  engine?: string;
  run?: string;
  prepare?: string;
  start: (preview: PrimaryRun, cmd?: string, program?: Program) => void;
  open?: () => void;
  close: () => void;
  refresh: () => void;
}) {
  const fromTeam = !!shared;
  const [attempt, retry] = useState(0);
  const [info, setInfo] = useState<Info>();
  const [busy, setBusy] = useState("Reading commits...");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [remote, choose] = useState(false);
  const [useCommand, setMode] = useState(!!run);
  const [cmd, edit] = useState(run || "");
  const [before, setBefore] = useState(prepare || "");
  const [pin, setPin] = useState(false);
  const [progress, report] = useState<Progress>();
  const mounted = useRef(false);
  const request = useRef<string | undefined>(undefined);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    setInfo(undefined);
    setError("");
    setStatus("");
    setBusy(fromTeam ? "Checking pushed version..." : "Reading commits...");
    report(undefined);
    queueMicrotask(async () => {
      if (!active) return;
      const id = fromTeam ? crypto.randomUUID() : undefined;
      const unlisten = id
        ? await onTransfer((event) => {
            if (active && request.current === event.id) report(event);
          }).catch(() => undefined)
        : undefined;
      if (!active) {
        unlisten?.();
        return;
      }
      request.current = id;
      git<Info>(root, fromTeam ? "sharedPreview" : "primaryInfo", {
        branch,
        id,
      })
        .then((data) => {
          if (active) setInfo(data);
        })
        .catch((e) => {
          if (active) setError(String(e));
        })
        .finally(() => {
          unlisten?.();
          if (active) {
            request.current = undefined;
            setBusy("");
          }
        });
    });
    return () => {
      active = false;
      mounted.current = false;
      if (request.current) {
        void git(root, "cancelPreview", { id: request.current }).catch(
          () => {},
        );
        request.current = undefined;
      }
    };
  }, [root, branch, fromTeam, attempt]);
  const tracking = info?.tracking;
  const source = tracking?.replace(/^refs\/remotes\//, "");
  const tip = remote ? info?.remote : info?.local;
  const mismatch = !!expected && !!tip && tip.sha !== expected;
  const different = shared?.filter((r) => r.head && r.head !== tip?.sha);
  const [picked, pickProject] = useState("");
  const godot = tip?.projects.includes(picked) ? picked : tip?.projects[0];
  const command = useCommand || !godot;
  const [temporarySaves, setTemporary] = useState(true);
  useEffect(() => setTemporary(true), [tip?.sha, godot, command, engine]);
  const saveNotice = command
    ? "Custom commands can overwrite your regular saves and app data."
    : temporarySaves
      ? "Temporary saves are deleted on exit. Engine wrappers can ignore this setting. Cloud saves and custom paths can still change."
      : "This test can overwrite your regular saves.";
  const missing = tip
    ? tip.missing +
      " missing Git LFS asset" +
      (tip.missing === 1 ? "" : "s") +
      " (" +
      (tip.size < 1024
        ? tip.size + " bytes"
        : Math.ceil((tip.size / 1024 / 1024) * 10) / 10 + " MB") +
      ")"
    : "";
  async function download() {
    if (
      !tip ||
      !(await confirmAction(
        "Download " +
          missing +
          " from the configured Git LFS server for " +
          tip.sha.slice(0, 10) +
          "? This only updates the local asset cache.",
      ))
    )
      return;
    if (!mounted.current) return;
    setBusy("Downloading assets...");
    setStatus("");
    setError("");
    try {
      const id = (request.current = fromTeam ? crypto.randomUUID() : undefined);
      const data = await git<Info>(root, "primaryAssets", {
        branch,
        id,
        tracking,
        sha: tip.sha,
        remote,
        shared: shared ? true : undefined,
        approved: true,
      });
      if (!mounted.current) return;
      setInfo(data);
      const downloaded = remote ? data.remote : data.local;
      if (downloaded?.sha !== tip.sha)
        setError("The branch changed. Review the new version before testing.");
      else if (downloaded.missing)
        setError(
          "Some assets are still missing. Check the Git LFS server and local cache.",
        );
      else setStatus("Assets downloaded.");
    } catch (e) {
      setError(String(e));
    } finally {
      request.current = undefined;
      setBusy("");
    }
  }
  const canPin = !!engine?.endsWith("_win64.exe") && !!before.trim();
  const staged = canPin && pin && !command;
  async function check() {
    if (
      !info ||
      !(await confirmAction(
        "Download updates for " +
          source +
          "? This contacts the Git server and updates the saved remote version. Your local branch and files stay as they are.",
      ))
    )
      return;
    if (!mounted.current) return;
    setBusy("Checking for updates...");
    setStatus("");
    setError("");
    try {
      const data = await git<Info>(root, "primaryFetch", {
        branch,
        tracking,
        sha: info.local.sha,
        approved: true,
      });
      if (!mounted.current) return;
      setInfo(data);
      choose(false);
      setStatus(
        data.remote?.sha === data.local.sha
          ? "Up to date. Both versions match."
          : (data.relation || "The versions differ.") +
              " Choose which one to test.",
      );
      refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }
  async function launch() {
    if (!tip || mismatch) return;
    const steps = command
      ? cmd.trim()
      : [
          staged
            ? "Copy the selected Godot and its console executable into .context/tools/engine."
            : "",
          before.trim(),
          engine,
          "Import and play " +
            (godot === "." ? "from the project root" : godot),
        ]
          .filter(Boolean)
          .join("\n");
    if (
      !(await confirmAction(
        "Run " +
          (remote || shared ? source : branch) +
          " at " +
          tip.sha.slice(0, 10) +
          " on this device? Only run trusted code. It can download files and access other folders.\n\n" +
          saveNotice +
          "\n\n" +
          (shared ? (info?.address || "Git address hidden") + "\n\n" : "") +
          steps,
      ))
    )
      return;
    if (!mounted.current) return;
    start(
      {
        branch,
        sha: tip.sha,
        remote,
        shared: shared ? true : undefined,
        tracking,
        approved: true,
        prepare: (!command && before.trim()) || undefined,
        pin: staged,
      },
      command ? cmd.trim() : undefined,
      command
        ? undefined
        : { name: "preview", args: [godot!], engine, temporarySaves },
    );
  }
  return (
    <>
      <div className="primaryTest">
        <div className="row">
          <GitBranch />
          <strong className="grow">{branch}</strong>
          {shared && (
            <button
              className="outline"
              disabled={!!busy}
              onClick={() => retry((n) => n + 1)}
            >
              Check again
            </button>
          )}
          {source && !shared && (
            <button className="outline" disabled={!!busy} onClick={check}>
              <Download />
              Check for updates
            </button>
          )}
        </div>
        <p>
          {shared
            ? "Test a temporary copy of the latest push. Changes still on another device are excluded."
            : "Run a temporary copy of a commit."}{" "}
          Your current workspace stays open. Local edits and installed
          dependencies are left out.
        </p>
        {busy && shared ? (
          <DownloadStatus
            key={busy}
            assets={!!info}
            progress={info ? undefined : progress}
          />
        ) : (
          (busy || status) && <small role="status">{busy || status}</small>
        )}
        {error && <p role="alert">{error}</p>}
        {mismatch && (
          <p role="alert">
            This note refers to {expected?.slice(0, 10)}, but the branch now
            points to {tip?.sha.slice(0, 10)}. Open the revision note to review
            that commit, or choose Test pushed version in Workspaces to test the
            latest push.
          </p>
        )}
        {!mismatch && info && tip && (
          <>
            {different?.length ? (
              <p className="differentRevision">
                {different
                  .map((r) => r.nickname + " (" + r.head.slice(0, 8) + ")")
                  .join(", ")}{" "}
                reported a different commit. This test will use the Git version
                below.
              </p>
            ) : null}
            {[info.local, info.remote].map(
              (commit, i) =>
                commit &&
                (!i || commit.sha !== info.local.sha) && (
                  <label key={i} className="commitChoice">
                    {info.remote && info.remote.sha !== info.local.sha && (
                      <input
                        disabled={!!busy}
                        type="radio"
                        name="version"
                        checked={remote === !!i}
                        onChange={() => choose(!!i)}
                      />
                    )}
                    <span>
                      <small>
                        {i || shared
                          ? "Downloaded from " + source
                          : "Last local commit"}{" "}
                        /{" "}
                        {new Date(Number(commit.date) * 1000).toLocaleString()}
                      </small>
                      {shared && (
                        <small>{info.address || "Git address hidden"}</small>
                      )}
                      <strong>{commit.title}</strong>
                      <code>{commit.sha.slice(0, 10)}</code>
                    </span>
                  </label>
                ),
            )}
            {tip.missing === 0 && (
              <small>No missing Git LFS assets detected.</small>
            )}
            {tip.missing > 0 && (
              <div role="status" className="row">
                <small className="grow">
                  {missing}
                  {!source &&
                    ". Link this branch to a remote to download them."}
                </small>
                {source && (
                  <button
                    className="outline"
                    disabled={!!busy}
                    onClick={download}
                  >
                    <Download />
                    Download assets
                  </button>
                )}
              </div>
            )}
            {godot && (
              <label>
                How to run
                <select
                  value={command ? "custom" : "game"}
                  onChange={(e) => setMode(e.target.value === "custom")}
                >
                  <option value="game">Import and play in Godot</option>
                  <option value="custom">Run a command</option>
                </select>
              </label>
            )}
            {command ? (
              <label>
                Run command
                <textarea
                  value={cmd}
                  placeholder="Include setup steps, then start the app"
                  rows={2}
                  onChange={(e) => edit(e.target.value)}
                />
                <small>
                  Use a foreground command. The temporary folder is removed when
                  it exits. {saveNotice}
                </small>
              </label>
            ) : (
              <>
                {tip.projects.length > 1 && (
                  <label>
                    Godot project
                    <select
                      value={godot}
                      onChange={(e) => pickProject(e.target.value)}
                    >
                      {tip.projects.map((path) => (
                        <option key={path} value={path}>
                          {path === "." ? "Project root" : path}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {godot !== "." && tip.projects.length === 1 && (
                  <small>Project folder: {godot}</small>
                )}
                {engine ? (
                  <EngineCheck key={engine} engine={engine} root={root} />
                ) : (
                  <small>
                    Select a Godot executable in Project actions first.
                  </small>
                )}
                <div>
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={temporarySaves}
                      onChange={(e) => setTemporary(e.target.checked)}
                    />
                    Use temporary Godot saves
                  </label>
                  <small>{saveNotice}</small>
                  {temporarySaves && (
                    <small style={{ display: "block", marginTop: 4 }}>
                      Imports and setup may lose access to your usual tool
                      settings and export templates.
                    </small>
                  )}
                </div>
                <details open={!!prepare || undefined}>
                  <summary>Build before playing</summary>
                  <label>
                    Preparation command (
                    {navigator.platform.startsWith("Win") ? "PowerShell" : "sh"}
                    )
                    <textarea
                      rows={2}
                      value={before}
                      onChange={(e) => setBefore(e.target.value)}
                      placeholder="Optional build or setup script"
                    />
                  </label>
                  {canPin && (
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={pin}
                        onChange={(e) => setPin(e.target.checked)}
                      />
                      Copy this engine and its console executable to
                      .context/tools/engine
                    </label>
                  )}
                </details>
              </>
            )}
          </>
        )}
      </div>
      <footer className="row">
        {open && (
          <button
            disabled={!!busy}
            onClick={open}
            title="Open the primary workspace to review edits and pull updates"
          >
            Open primary workspace
          </button>
        )}
        <div className="grow" />
        <button onClick={close}>
          {busy && shared ? "Cancel download" : "Cancel"}
        </button>
        <button
          className="primary"
          disabled={
            mismatch ||
            !tip ||
            !!tip.missing ||
            !!busy ||
            !(command ? cmd.trim() : engine)
          }
          onClick={launch}
        >
          <Play />
          Test version
        </button>
      </footer>
    </>
  );
}
