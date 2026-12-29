import { useCallback, useEffect, useRef, useState } from "react";
import {
  Hammer,
  FlaskConical,
  Play,
  Settings2,
  Square,
  Terminal,
  GitBranch,
  ListChecks,
  CircleAlert,
  FileText,
  Server,
} from "lucide-react";
import { Pop } from "./controls";
import { LaunchMenu, WorkspaceTools } from "./Preferences";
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
        <option value="test">Run tests</option>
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
  discover,
  ask,
}: {
  slot: Shortcut;
  reset?: () => void;
  items: Entry[];
  choose: (item?: Entry) => void;
  discover?: () => void;
  ask: () => void;
}) {
  const actions = items.filter((e) => e.type === "action");
  return (
    <div className="actionLibrary">
      {reset && (
        <>
          <p role="alert">
            Your shortcut changed or is no longer available. Review a
            replacement or remove the shortcut.
          </p>
          <button className="choice" onClick={reset}>
            Remove unavailable shortcut
          </button>
        </>
      )}
      <p>
        {slot === "prepare"
          ? "Build first. Godot opens only when the build succeeds."
          : slot === "test"
            ? "Choose a command to run tests in this workspace. The app can keep running."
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
      {discover && (
        <button className="choice" onClick={discover}>
          <ListChecks />
          Find project actions locally
        </button>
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
  primaryLabel,
  preview,
  version,
  engine,
  root,
  project,
  notify,
  failedPlay,
  help,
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
  report,
  findRunner,
}: {
  primaryLabel?: string;
  preview?: TerminalTab;
  version?: { head: string; changed: number };
  engine?: string;
  root: string;
  project: string;
  notify: (message: string) => void;
  failedPlay: boolean;
  help?: string;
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
    shortcut?: Shortcut,
  ) => string | undefined;
  activate: (id: string) => void;
  stop: (t: TerminalTab) => void;
  more: () => void;
  report?: () => void;
  findRunner?: (name?: string) => void;
}) {
  const { saved, lapsed, stored, invalid } = shortcuts(root, items, project);
  const game = godot !== undefined;
  const primary = saved.run || (game ? saved.prepare : undefined);
  const playing = tabs.find(
    (t) => t.exit == null && t.program?.name === "play",
  );
  const active = (slot: Shortcut) =>
    tabs.find((t) => t.exit == null && t.shortcut === slot);
  const builder = active("build");
  const testing = active("test");
  const preparing = active("prepare");
  const job = playing || active("run") || preparing;
  const blocked = (cmd: string) =>
    !!(
      (cmd === saved.prepare?.body && builder) ||
      (cmd === saved.build?.body && preparing)
    );
  const run = (item: Entry) => {
    const checked = shortcuts(root, items, project).saved;
    const slot = (Object.keys(checked) as Shortcut[]).find(
      (k) => checked[k] === item,
    );
    const running = slot
      ? active(slot)
      : tabs.find((t) => t.exit == null && t.cmd === item.body);
    if (running) return stop(running);
    if (!slot) return review(item);
    if (blocked(item.body))
      return notify("Wait for the current build to finish.");
    terminal(item.body, false, item.title, slot);
  };
  const [pending, setPending] = useState<{
    root: string;
    branch: string;
    project: string;
    godot?: string;
    engine?: string;
    id: string;
    action: Entry;
    temporarySaves: boolean;
  }>();
  const canPlay = game && ready;
  const unavailable = !primary && !game;
  const start = (temporarySaves = false) => {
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
      const id = terminal(prep.body, false, prep.title, "prepare");
      if (id)
        setPending({
          root,
          branch,
          project,
          godot,
          engine,
          id,
          action: { ...prep },
          temporarySaves,
        });
    } else launch(temporarySaves ? "play-temporary" : "play", godot);
  };
  const last = (match: (t: TerminalTab) => boolean) =>
    tabs.filter(match).at(-1);
  const outputs = [
    job ||
      last(
        (t) =>
          t.program?.name === "play" ||
          t.shortcut === "run" ||
          t.shortcut === "prepare",
      ),
    testing || last((t) => t.shortcut === "test"),
    builder || last((t) => t.shortcut === "build"),
    preview?.preview?.approved &&
    (preview.exit == null || (!preview.stopped && preview.exit !== 0))
      ? preview
      : undefined,
  ].filter(
    (tab, i, all): tab is TerminalTab => !!tab && all.indexOf(tab) === i,
  );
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
      pending.project !== project ||
      pending.godot !== godot ||
      (pending.engine !== engine && (!!engine || currentBuild.exit != null)) ||
      pending.action.title !== saved.prepare?.title ||
      pending.action.id !== saved.prepare?.id ||
      pending.action.body !== saved.prepare?.body
    ) {
      notify(
        "Playtest cancelled because the workspace, engine, terminal or command changed.",
      );
      setPending(undefined);
      return;
    }
    if (currentBuild.exit == null) return;
    setPending(undefined);
    if (currentBuild.exit === 0 && !currentBuild.stopped && !playing) {
      if (canPlay)
        launch(pending.temporarySaves ? "play-temporary" : "play", godot);
      else notify("Build finished. Set up Godot to play this workspace.");
    }
  }, [
    pending,
    currentBuild,
    engine,
    project,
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
    if (tab.stopped) {
      if (tab.preview) return "Stopping preview...";
      const verb = tab.exit == null ? "Stopping..." : "Stopped";
      if (tab.shortcut === "build") return "Build: " + verb.toLowerCase();
      if (tab.shortcut === "test") return "Tests: " + verb.toLowerCase();
      return verb;
    }
    if (tab.preview) {
      const source = tab.preview.shared ? "Shared test" : "Primary test";
      return source + (tab.exit == null ? " running" : " failed");
    }
    if (tab.shortcut === "prepare") {
      if (tab.exit == null)
        return tab === currentBuild
          ? "Building before play"
          : "Preparing workspace";
      return tab.exit ? "Build failed. Game not started" : "Build output";
    }
    if (tab.shortcut === "test")
      return tab.exit == null
        ? "Testing..."
        : tab.exit === 0
          ? "Tests passed"
          : "Tests failed";
    if (tab.shortcut === "build")
      return tab.exit == null
        ? "Building..."
        : tab.exit === 0
          ? "Build output"
          : "Build failed";
    if (tab.exit == null)
      return tab.program?.temporarySaves
        ? "Playing with temporary saves"
        : tab.program
          ? "Playing"
          : "Running";
    if (tab.exit !== 0) return tab.program ? "Playtest failed" : "Run failed";
    return tab.program ? "Playtest ended" : "Run ended";
  }
  const source = version
    ? version.changed
      ? version.changed +
        (version.changed === 1
          ? " local change included"
          : " local changes included")
      : "Saved files"
    : "Workspace files";
  const context = [
    "Runs files saved in this workspace, including uncommitted changes. Unsaved drafts are excluded.",
    branch + (version?.head ? " / " + version.head.slice(0, 8) : ""),
    root,
  ].join("\n");
  const control = (inline: boolean) => {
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
              : canPlay && !saved.run && !lapsed
                ? (primary?.body || label) +
                  "\n" +
                  context +
                  "\nUses your normal saves. Other versions of this game may share them."
                : (primary?.body || label) + "\n" + context
        }
        onClick={() => start()}
      >
        <Icon />
        {label}
      </button>
    );
  };
  const [inView, show] = useState(false);
  const [hold, holdHeader] = useState<boolean>();
  const visible = hold ?? inView;
  const header = {
    onPointerEnter: () => holdHeader(visible),
    onPointerLeave: (e: React.PointerEvent) => {
      if (!e.currentTarget.matches(":focus-within")) holdHeader(undefined);
    },
    onFocus: () => holdHeader(visible),
    onBlur: (e: React.FocusEvent) => {
      if (
        !e.currentTarget.matches(":hover") &&
        !e.currentTarget.contains(e.relatedTarget)
      )
        holdHeader(undefined);
    },
  };
  const observeRun = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => show(entries.at(-1)!.intersectionRatio >= 0.85),
      { root: element.closest(".feed"), threshold: 0.85 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      show(false);
    };
  }, []);
  const buildLabel = game ? "Build full game" : "Build app";
  const temporary = (close: () => void) =>
    !job &&
    canPlay &&
    !saved.run &&
    !lapsed && (
      <button
        onClick={() => {
          close();
          start(true);
        }}
        title="Request a fresh Godot user:// folder until the game stops. Engine wrappers may ignore this setting. Preparation commands, cloud saves and custom paths can still change your data."
        disabled={!!builder && !!saved.prepare}
      >
        <Play />
        Play with temporary saves
      </button>
    );
  function previousRun({ report }: TerminalTab) {
    if (!report?.revision || !version?.head) return;
    if (report.revision !== version.head)
      return "From " + report.revision.slice(0, 8);
    if (report.branch !== branch) return "From " + report.branch;
    if (report.changed !== undefined && report.changed !== version.changed)
      return "Edits changed since launch";
  }
  const logs = (close?: () => void) =>
    outputs.map((tab) => {
      const failed = !!tab.exit && !tab.stopped;
      if (close && !failed && (tab.exit != null || tab.preview)) return null;
      const active = tab.exit == null;
      const revision = tab.preview
        ? tab.preview.branch + " / " + tab.preview.sha.slice(0, 8)
        : previousRun(tab);
      const label = status(tab);
      const stopLabel =
        active &&
        !tab.stopped &&
        (tab.preview
          ? "Stop preview"
          : tab === builder
            ? "Stop build"
            : undefined);
      return (
        <div className="runResult" key={tab.id}>
          <button
            className={"runLog" + (failed ? " failure" : "")}
            onClick={() => {
              close?.();
              activate(tab.id);
            }}
            title={
              "Show output: " +
              (tab.name || label) +
              (tab.report?.revision
                ? "\nAt launch: " +
                  tab.report.branch +
                  " / " +
                  tab.report.revision.slice(0, 8) +
                  ". Rerun after editing."
                : "")
            }
          >
            {failed ? <CircleAlert /> : <Terminal />}
            <span>{label}</span>
            {revision && <code>{revision}</code>}
            {failed ? (
              <span>View error</span>
            ) : active ? (
              <span>Log</span>
            ) : tab.finished ? (
              <time dateTime={new Date(tab.finished).toISOString()}>
                {new Date(tab.finished).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            ) : null}
          </button>
          {stopLabel && !close && (
            <button className="stopRun" onClick={() => stop(tab)}>
              <Square />
              {stopLabel}
            </button>
          )}
        </div>
      );
    });
  const gameHint = (close?: () => void) => {
    if (!canPlay || job || saved.run || lapsed) return null;
    const failed = outputs.some(
      (t) => t.program?.name === "play" && !!t.exit && !t.stopped,
    );
    if (!help && !failed) return null;
    return (
      <button
        className="runLog"
        onClick={() => {
          close?.();
          more();
        }}
      >
        <CircleAlert />
        {help || "Check game setup"}
      </button>
    );
  };
  const menu = (close: () => void) => (
    <div className="workspaceRunMenu">
      <small title={context}>
        {branch} / {source}
      </small>
      {logs(close)}
      {gameHint(close)}
      {temporary(close)}
    </div>
  );
  const inline = (
    <section className="playCurrent" aria-label="Current version">
      <div className="launch row" ref={observeRun}>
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
                {temporary(close)}
                <button
                  disabled={builder?.stopped || (!builder && !!preparing)}
                  onClick={act(() =>
                    builder
                      ? stop(builder)
                      : saved.build
                        ? run(saved.build)
                        : setup("build"),
                  )}
                  title={saved.build?.body}
                >
                  {builder ? <Square /> : <Hammer />}
                  {builder
                    ? "Stop build"
                    : stored.build && !saved.build
                      ? "Review build command"
                      : buildLabel}
                  <small>{saved.build?.title || "Set up"}</small>
                </button>
                {findRunner && (
                  <button onClick={act(() => findRunner(saved.build?.title))}>
                    <Server />
                    Build on a runner
                    <small>{saved.build?.title || "Devices"}</small>
                  </button>
                )}
                <button
                  onClick={act(() =>
                    saved.test ? review(saved.test) : setup("test"),
                  )}
                >
                  <FlaskConical />
                  {saved.test ? "Review test command" : "Set up tests"}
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
                  <WorkspaceTools
                    primary={primaryLabel}
                    godot={godot}
                    launch={launch}
                    close={close}
                  />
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
      {(stored.test || testing) && (
        <button
          disabled={testing?.stopped}
          className="outline"
          title={testing?.cmd || saved.test?.body}
          onClick={() =>
            testing
              ? stop(testing)
              : saved.test
                ? run(saved.test)
                : setup("test")
          }
        >
          {testing ? <Square /> : <FlaskConical />}
          {testing ? "Stop tests" : saved.test ? "Test" : "Review test command"}
        </button>
      )}
      <span className="runSource" title={context}>
        <span className="runBranch">
          <GitBranch />
          {branch}
        </span>
        <span>{source}</span>
      </span>
      {logs()}
      {gameHint()}
      {report && (
        <button className="runLog" title="Review run report" onClick={report}>
          <FileText />
          Run report
        </button>
      )}
    </section>
  );
  const button = game || saved.run || lapsed || job ? control(false) : null;
  const standalone = visible || !button;
  const toolbar = (
    <div className="launch row" {...header}>
      {!visible && button}
      <LaunchMenu
        primary={primaryLabel}
        workspace={visible ? undefined : menu}
        quiet={standalone}
        standalone={standalone}
        trusted={(item) => Object.values(saved).includes(item)}
        running={(item) =>
          tabs.some((t) => t.exit == null && t.cmd === item.body)
        }
        godot={godot}
        items={items}
        launch={launch}
        review={run}
        more={more}
      />
    </div>
  );
  return {
    inline,
    toolbar,
    project,
    setup,
    stop,
    review,
    running: !!(job || builder || testing),
    button,
    saved,
    blocked,
    stored,
    lapsed,
    invalid,
    run,
  };
}
