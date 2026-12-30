import { useEffect, useRef, useState } from "react";
import {
  Hammer,
  Play,
  Settings2,
  Square,
  Terminal,
  GitBranch,
  ListChecks,
  CircleAlert,
} from "lucide-react";
import { Pop } from "./controls";
import { WorkspaceTools } from "./Preferences";
import { shortcuts, type Shortcut } from "./play-shortcuts";
import type { Entry } from "./state";
import type { TerminalTab } from "./terminal";

export function ShortcutField({
  value,
  game,
  set,
}: {
  value: Shortcut | "";
  game: boolean;
  set: (v: Shortcut | "") => void;
}) {
  return (
    <label className="shortcutField">
      Shortcut for this workspace
      <select
        aria-label="Shortcut for this workspace"
        value={value}
        onChange={(e) => set(e.target.value as Shortcut | "")}
      >
        <option value="">Review each time</option>
        <option value="run">
          {game ? "Run instead of Godot" : "Run current version"}
        </option>
        {game && <option value="prepare">Build before playing in Godot</option>}
        <option value="build">{game ? "Build full game" : "Build app"}</option>
      </select>
      {value && (
        <small>
          Saving lets you run this command in one click on this computer. Only
          approve commands you trust.
        </small>
      )}
    </label>
  );
}

export function ChooseShortcut({
  slot,
  reset,
  items,
  choose,
  ask,
}: {
  slot: Shortcut;
  reset?: () => void;
  items: Entry[];
  choose: (item?: Entry) => void;
  ask: () => void;
}) {
  const actions = items.filter((e) => e.type === "action");
  return (
    <div className="actionLibrary">
      {reset && (
        <>
          <p role="alert">
            Your shortcut changed or is no longer available. Review a
            replacement or remove the shortcut before playing.
          </p>
          <button className="choice" onClick={reset}>
            Remove unavailable shortcut
          </button>
        </>
      )}
      <p>
        {slot === "prepare"
          ? "Build first. Godot opens only when the build succeeds."
          : slot === "build"
            ? "Choose a command to make a full build from the files in this workspace."
            : "Choose a command to start the app in this workspace."}
      </p>
      {actions.length > 0 && (
        <>
          <h4>Review a saved command</h4>
          {actions.map((e) => (
            <button className="choice" key={e.id} onClick={() => choose(e)}>
              {e.title}
              <code>{e.body}</code>
            </button>
          ))}
        </>
      )}
      <button className="choice" onClick={() => choose()}>
        <Terminal />
        Enter a command
      </button>
      <button className="primary" onClick={ask}>
        Ask the agent to find a command
      </button>
    </div>
  );
}

export function useCurrentVersion({
  root,
  project,
  notify,
  failedPlay,
  branch,
  items,
  tabs,
  godot,
  ready,
  setup,
  review,
  launch,
  terminal,
  activate,
  stop,
  more,
}: {
  root: string;
  project: string;
  notify: (message: string) => void;
  failedPlay: boolean;
  branch: string;
  items: Entry[];
  tabs: TerminalTab[];
  godot?: string;
  ready: boolean;
  setup: (slot: Shortcut) => void;
  review: (entry: Entry) => void;
  launch: (mode: string, path?: string) => unknown;
  terminal: (
    command?: string,
    create?: boolean,
    name?: string,
  ) => string | undefined;
  activate: (id: string) => void;
  stop: (t: TerminalTab) => void;
  more: () => void;
}) {
  const { saved, lapsed, stored, invalid } = shortcuts(root, items, project);
  const game = godot !== undefined;
  const primary = saved.run || (game ? saved.prepare : undefined);
  const playing = tabs.find(
    (t) => t.exit == null && t.program?.name === "play",
  );
  const active = (item?: Entry) =>
    item && tabs.find((t) => t.exit == null && t.cmd === item.body);
  const job = playing || active(primary);
  const builder = active(saved.build);
  const preparing = active(saved.prepare);
  const blocked = (cmd: string) =>
    !!(
      (cmd === saved.prepare?.body && builder) ||
      (cmd === saved.build?.body && preparing)
    );
  const run = (item: Entry) => {
    const running = active(item);
    if (running) return stop(running);
    if (!Object.values(shortcuts(root, items, project).saved).includes(item))
      return review(item);
    if (blocked(item.body))
      return notify("Wait for the current build to finish.");
    terminal(item.body, false, item.title);
  };
  const [pending, setPending] = useState<{
    root: string;
    branch: string;
    id: string;
    action: Entry;
  }>();
  const canPlay = game && ready;
  const unavailable = !primary && !game;
  const start = () => {
    if (job) return stop(job);
    const expired = shortcuts(root, items, project).lapsed;
    if (expired) return setup(expired);
    if (saved.run) return run(saved.run);
    if (!game) return setup("run");
    if (!ready) return more();
    if (saved.prepare) {
      const prep = saved.prepare;
      if (builder) return notify("Wait for the current build to finish.");
      if (shortcuts(root, items, project).saved.prepare !== prep)
        return review(prep);
      const id = terminal(prep.body, false, prep.title);
      if (id) setPending({ root, branch, id, action: { ...prep } });
    } else launch("play", godot);
  };
  const last = tabs
    .filter(
      (t) =>
        t.program?.name === "play" ||
        (t.cmd && (t.cmd === primary?.body || t.cmd === saved.build?.body)),
    )
    .at(-1);
  const selected = job || builder || last;
  const failed = !!selected?.exit && !selected.stopped;
  const currentBuild = pending && tabs.find((t) => t.id === pending.id);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(
    () => () => {
      if (pendingRef.current)
        notify(
          "Playtest cancelled after switching projects. The build can finish in its terminal.",
        );
    },
    [],
  );
  useEffect(() => {
    if (!pending) return;
    if (
      !currentBuild ||
      pending.root !== root ||
      pending.branch !== branch ||
      pending.action.title !== saved.prepare?.title ||
      pending.action.id !== saved.prepare?.id ||
      pending.action.body !== saved.prepare?.body
    ) {
      notify(
        "Playtest cancelled because the workspace, terminal or command changed.",
      );
      setPending(undefined);
      return;
    }
    if (currentBuild.exit == null) return;
    setPending(undefined);
    if (currentBuild.exit === 0 && !currentBuild.stopped && !playing) {
      if (canPlay) launch("play", godot);
      else notify("Build finished. Set up Godot to play this workspace.");
    }
  }, [
    pending,
    currentBuild,
    root,
    branch,
    saved.prepare,
    canPlay,
    playing,
    godot,
  ]);
  function buttonLabel(inline: boolean) {
    if (job === playing && playing) return "Stop playtest";
    if (job) return job === currentBuild ? "Stop build" : "Stop";
    if (lapsed) return "Review shortcut";
    if (saved.run) return inline ? "Run current version" : "Run";
    if (unavailable) return "Set up run";
    if (!canPlay) return "Set up playtest";
    if (failedPlay) return "Retry playtest";
    if (saved.prepare) return "Build and play";
    return inline ? "Play current version" : "Playtest";
  }
  function status(tab: TerminalTab) {
    if (tab.stopped) return tab.exit == null ? "Stopping..." : "Stopped";
    if (tab.exit == null) return "View output";
    if (tab.exit !== 0) return "View error";
    return tab.cmd && tab.cmd === saved.build?.body
      ? "Build output"
      : "View output";
  }
  const control = (inline: boolean, close?: () => void) => {
    const label = buttonLabel(inline);
    const Icon = job
      ? Square
      : lapsed || unavailable || (!saved.run && !canPlay)
        ? Settings2
        : Play;
    return (
      <button
        className={"primary" + (job ? " stopRun" : "")}
        disabled={job?.stopped || (!job && !!builder && !!saved.prepare)}
        title={
          job
            ? label
            : builder && saved.prepare
              ? "Wait for the current build to finish"
              : primary?.body || label
        }
        onClick={() => {
          close?.();
          start();
        }}
      >
        <Icon />
        {label}
      </button>
    );
  };
  const buildLabel = game ? "Build full game" : "Build app";
  const inline = (
    <section className="playCurrent" aria-label="Current version">
      <div className="launch row">
        {control(true)}
        <Pop
          title="Run and build options"
          label={null}
          cls="primary launchMenu"
        >
          {(close) => {
            const act = (fn: () => unknown) => () => {
              close();
              fn();
            };
            return (
              <div className="launchList">
                <button
                  disabled={!builder && !!preparing}
                  onClick={act(() =>
                    saved.build ? run(saved.build) : setup("build"),
                  )}
                  title={saved.build?.body}
                >
                  {builder ? <Square /> : <Hammer />}
                  {builder ? "Stop build" : buildLabel}
                  <small>{saved.build?.title || "Set up"}</small>
                </button>
                {game && !saved.prepare && (
                  <button onClick={act(() => setup("prepare"))}>
                    <ListChecks />
                    Build before playing<small>Set up</small>
                  </button>
                )}
                {primary && (
                  <button onClick={act(() => review(primary))}>
                    <Settings2 />
                    Review run command
                  </button>
                )}
                {saved.build && (
                  <button onClick={act(() => review(saved.build!))}>
                    <Settings2 />
                    Review build command
                  </button>
                )}
                <section>
                  <WorkspaceTools godot={godot} launch={launch} close={close} />
                </section>
                <button className="moreActions" onClick={act(more)}>
                  <Settings2 />
                  Project actions
                </button>
              </div>
            );
          }}
        </Pop>
      </div>
      <span className="runBranch" title={"Runs files saved on disk in " + root}>
        <GitBranch />
        {branch}
      </span>
      {selected && (
        <button
          className="runLog"
          onClick={() => activate(selected.id)}
          title={"Show output: " + selected.name}
        >
          {failed ? <CircleAlert /> : <Terminal />}
          {status(selected)}
        </button>
      )}
    </section>
  );
  return {
    inline,
    button: game || saved.run || lapsed || job ? control(false) : null,
    menuButton: (close: () => void) => control(false, close),
    saved,
    blocked,
    stored,
    lapsed,
    invalid,
    run,
  };
}
