import { useState, useEffect, useMemo } from "react";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { RotateCw, FolderOpen, FileText } from "lucide-react";
import { confirmAction } from "./confirm";
import { call } from "./native";
import type { TerminalTab } from "./terminal";

type Project = {
  path: string;
  required: string;
  local: boolean;
  scene: {
    state: "missing" | "found" | "unset" | "custom" | "unknown" | "uid";
    value: string;
  };
  imported: boolean;
};
type Inspection = {
  project?: Project;
  error?: string;
  key: string;
  checkedAt?: number;
};
function advice(project: Project, assets: boolean) {
  const { scene, imported, required } = project;
  if (scene?.state === "unset")
    return {
      label: "No default main scene",
      detail:
        "If the game does not use a platform-specific scene, open in Godot and choose one in Project Settings under Application / Run / Main Scene.",
    };
  if (scene?.state === "missing")
    return {
      label: "Main scene not found",
      detail:
        "Check that the scene exists in this workspace. If it moved, choose it again in Godot under Project Settings / Application / Run / Main Scene.",
    };
  if (
    !imported &&
    required.startsWith("4.") &&
    (assets || scene?.state === "uid")
  )
    return {
      label: "Check asset imports",
      detail:
        "No import folder found. Open in Godot once, wait for the import to finish, then check again. Only open projects you trust. Editor scripts can run and update files.",
    };
}

export function useGameCheck(
  root: string,
  folder: string | undefined,
  paths: string[],
  showing: boolean,
  tabs: TerminalTab[],
) {
  const finished = tabs.reduce(
    (latest, tab) =>
      tab.program?.name === "play" || tab.program?.name === "editor"
        ? Math.max(latest, tab.finished ?? 0)
        : latest,
    0,
  );
  const [result, set] = useState<Inspection>();
  const [revision, tick] = useState(0);
  const key = JSON.stringify([root, folder]);
  const assets = useMemo(
    () =>
      folder !== undefined &&
      paths.some(
        (path) =>
          (path.endsWith(".import") || path.endsWith(".gd")) &&
          (!folder || path.startsWith(folder + "/")),
      ),
    [folder, paths],
  );
  useEffect(() => {
    if (folder === undefined) return;
    let current = true;
    call<Project>("pty", root, "engine", { path: folder || "." })
      .then((project) => {
        if (current)
          set({ project, key, checkedAt: revision ? Date.now() : undefined });
      })
      .catch(() => {
        if (current)
          set({
            error:
              "Could not read project.godot. Check the game folder and refresh.",
            key,
          });
      });
    return () => {
      current = false;
    };
  }, [key, folder, root, paths, showing, revision, finished]);
  const checked = result?.key === key ? result : undefined;
  const detected = checked?.project;
  return {
    detected,
    error: checked?.error,
    checked: checked?.checkedAt,
    issue: detected ? advice(detected, assets) : undefined,
    recheck: () => tick((n) => n + 1),
  };
}

export function EngineCheck({
  engine,
  root,
  required,
  label,
}: {
  engine: string;
  root: string;
  required?: string;
  label?: string;
}) {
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
      const [major, minor] = result.version.split(".").map(Number);
      const [need, sub] = (required || "").split(".").map(Number);
      if (need && (major < need || (major === need && minor < sub)))
        return report(
          "Godot " +
            result.version +
            " is too old for this game. Select Godot " +
            required +
            " or newer.",
        );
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
        <small className="grow" title={engine}>
          {label || engine}
        </small>
        <button className="outline" disabled={busy} onClick={check}>
          {busy ? "Checking..." : "Check engine"}
        </button>
      </div>
      {status && <small role="status">{status}</small>}
    </div>
  );
}

export function GodotSetup({
  root,
  folder,
  engine,
  game,
  setEngine,
  open,
  launch,
}: {
  root: string;
  folder: string;
  engine: string;
  game: ReturnType<typeof useGameCheck>;
  setEngine: (p: string) => void;
  open: (path: string) => void;
  launch: (mode: string, path: string) => unknown;
}) {
  const { detected, error, issue, recheck } = game;
  const selected = engine || detected?.path;
  const settings = (folder ? folder + "/" : "") + "project.godot";
  const scene = detected?.scene;
  const version = detected?.required;
  const file = selected?.split(/[\\/]/).at(-1);
  return (
    <section className="godotSetup" aria-label="Game setup">
      <div className="row">
        <strong className="grow">Godot {version} project</strong>
        {!!game.checked && !error && (
          <small role="status">
            Checked {new Date(game.checked).toLocaleTimeString()}
          </small>
        )}
        <button onClick={recheck} title="Check project files again">
          <RotateCw />
          Recheck
        </button>
      </div>
      <div className="row wrap">
        <button className="outline" onClick={() => open(settings)}>
          <FileText />
          {settings}
        </button>
        {folder && (
          <button onClick={() => launch("folder", folder)}>
            <FolderOpen />
            Open game folder
          </button>
        )}
      </div>
      {scene?.value && (
        <small>
          Main scene {scene.state === "uid" ? "ID" : ""}{" "}
          <code>{scene.value}</code>
        </small>
      )}
      {issue && (
        <div className="gameAdvice" role="status">
          <strong>{issue.label}</strong>
          <p>{issue.detail}</p>
        </div>
      )}
      {error && <small role="alert">{error}</small>}
      {selected ? (
        <EngineCheck
          key={JSON.stringify([root, selected, version])}
          engine={selected}
          root={root}
          required={version}
          label={
            (engine
              ? "Selected"
              : detected?.local
                ? "From project"
                : "System") +
            " / " +
            file
          }
        />
      ) : (
        !error && (
          <small>
            {detected
              ? "Godot not found. Select a trusted Godot " +
                (version ? version + " " : "") +
                "executable to play."
              : "Checking game files..."}
          </small>
        )
      )}
      <div className="row">
        {selected && (
          <button className="outline" onClick={() => launch("godot", folder)}>
            Open in Godot
          </button>
        )}
        <button
          className={selected ? "" : "outline"}
          onClick={async () => {
            const file = await pickFile({ title: "Select Godot executable" });
            if (file) setEngine(file);
          }}
        >
          Select Godot
        </button>
        {engine && <button onClick={() => setEngine("")}>Reset</button>}
      </div>
    </section>
  );
}
