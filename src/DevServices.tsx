import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, ExternalLink } from "lucide-react";
import { call, git, type Repo } from "./native";
import { shortcuts } from "./play-shortcuts";
import {
  type CheckInput,
  type Revision,
  signature,
  recordCheck,
} from "./check-meta";
import { ProjectChecks, type CheckActions } from "./ProjectChecks";
import { Modal } from "./ui";
import { Pop } from "./controls";
import type { Workspace } from "./session";
import type { TerminalTab } from "./terminal";

type Failure = {
  id: string;
  name: string;
  status: string;
  code: number;
  time: number;
  log: string;
};
type Results = Map<string, Failure>;
const excerpt = (log: string, root: string) =>
  log
    .replace(/https?:\/\/[^\s]+/gi, "[URL]")
    .replaceAll(root, ".")
    .replaceAll(root.replaceAll("/", "\\"), ".");

export function useChecks(tabs: TerminalTab[]) {
  const [results] = useState(
    () => new WeakMap<Workspace, Map<string, Results>>(),
  );
  const current = useRef(tabs);
  current.current = tabs;
  async function before(tab: TerminalTab): Promise<CheckInput> {
    const revision = await git<Revision>(tab.root, "checkState").catch(
      () => undefined,
    );
    const saved =
      tab.shortcut &&
      tab.checkProject &&
      shortcuts(tab.root, tab.project.p.entries, tab.checkProject).saved[
        tab.shortcut
      ];
    if (!saved || saved.title !== tab.name || saved.body !== tab.cmd)
      throw Error("The shortcut changed. Review it before running this check.");
    return { revision, signature: await signature(saved) };
  }
  function finished(
    id: string,
    code: number,
    log: string,
    input?: CheckInput,
    stopped?: boolean,
  ) {
    const tab = current.current.find((t) => t.id === id);
    const kind = tab?.shortcut;
    if (!tab || (stopped ?? tab.stopped) || !kind || kind === "run") return;
    if (input && tab.checkProject && (kind === "test" || kind === "build")) {
      try {
        recordCheck(tab.checkProject, tab.root, kind, {
          ...input,
          id,
          time: Date.now(),
          code,
        });
      } catch {
        tab.project.notify(
          "Could not save this result on this device. Check available storage.",
        );
      }
    }
    const project = results.get(tab.project) || new Map<string, Results>();
    const checks = project.get(tab.root) || new Map<string, Failure>();
    if (code === 0) checks.delete(kind);
    else
      checks.set(kind, {
        id,
        name: tab.name || "Project action",
        status:
          kind === "test"
            ? "Tests failed"
            : kind === "prepare"
              ? "Setup failed"
              : "Build failed",
        code,
        time: Date.now(),
        log: excerpt(log, tab.root),
      });
    project.set(tab.root, checks);
    results.set(tab.project, project);
  }
  function attach(tab: TerminalTab, log: string) {
    const item = results
      .get(tab.project)
      ?.get(tab.root)
      ?.get(tab.shortcut || "");
    if (item?.id !== tab.id) return;
    item.log = excerpt(log, tab.root);
    tab.project.render();
  }
  return { before, finished, results, attach };
}

function ServiceLink({
  tab,
  notify,
  close,
}: {
  tab: TerminalTab & { origin: string };
  notify: (message: string) => void;
  close?: () => void;
}) {
  const origin = tab.origin;
  const label = origin.replace(/^https?:\/\//, "");
  return (
    <button
      className="serviceLink"
      title={"Open " + origin + " in browser"}
      aria-label={"Open " + origin + " in browser"}
      onClick={async () => {
        close?.();
        try {
          await call("pty", tab.root, "openService", { id: tab.id, origin });
        } catch (e) {
          notify(String(e));
        }
      }}
    >
      <ExternalLink />
      {label}
    </button>
  );
}

export function DevServices({
  repo,
  play,
  tabs,
  checks,
  activate,
  notify,
}: {
  repo: Repo;
  play: CheckActions;
  tabs: TerminalTab[];
  checks?: Results;
  activate: (id: string) => void;
  notify: (message: string) => void;
}) {
  const [selected, select] = useState<Failure>();
  const output = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const node = output.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [selected, selected?.log]);
  const live = Array.from(
    new Map(
      tabs
        .filter((t) => t.origins && !t.stopped && t.exit == null)
        .flatMap((t) =>
          t.origins!.map((origin) => [origin, { ...t, origin }] as const),
        ),
    ).values(),
  );
  const failures = Array.from(checks?.values() || []);
  const showLog = (id: string) => {
    if (tabs.some((t) => t.id === id)) activate(id);
    else select(failures.find((f) => f.id === id));
  };
  return (
    <>
      {live.length > 1 ? (
        <Pop title="Open local server" label={"Servers (" + live.length + ")"}>
          {(close) => (
            <div className="launchList">
              {live.map((t) => (
                <ServiceLink
                  key={t.origin}
                  tab={t}
                  close={close}
                  notify={notify}
                />
              ))}
            </div>
          )}
        </Pop>
      ) : (
        live[0] && <ServiceLink tab={live[0]} notify={notify} />
      )}
      <ProjectChecks
        repo={repo}
        play={play}
        tabs={tabs}
        logs={failures.map((f) => f.id)}
        showLog={showLog}
      />
      {failures.map((f) => (
        <button
          key={f.id}
          className="checkFailure"
          title={
            f.name +
            " / Exit " +
            f.code +
            " / " +
            new Date(f.time).toLocaleTimeString()
          }
          aria-label={"Show log: " + f.status}
          onClick={() => showLog(f.id)}
        >
          <CircleAlert />
          {f.status}
        </button>
      ))}
      {selected &&
        failures.includes(selected) &&
        createPortal(
          <Modal title={selected.status} close={() => select(undefined)}>
            <strong>{selected.name}</strong>
            <small>
              Exit {selected.code} / {new Date(selected.time).toLocaleString()}
            </small>
            <pre ref={output} className="recentOutput">
              {selected.log || "No output was captured."}
            </pre>
            <small>
              Only the last part of the output is kept. It stays in this app
              session.
            </small>
            <footer className="row">
              <button
                onClick={() => {
                  checks?.forEach((value, k) => {
                    if (value === selected) checks.delete(k);
                  });
                  select(undefined);
                }}
              >
                Dismiss result
              </button>
              <div className="grow" />
              <button className="primary" onClick={() => select(undefined)}>
                Close
              </button>
            </footer>
          </Modal>,
          document.body,
        )}
    </>
  );
}
