import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, ExternalLink } from "lucide-react";
import { call } from "./native";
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

export function useChecks(tabs: TerminalTab[]) {
  const [results] = useState(
    () => new WeakMap<Workspace, Map<string, Results>>(),
  );
  const current = useRef(tabs);
  current.current = tabs;
  function finished(id: string, code: number, log: string) {
    const tab = current.current.find((t) => t.id === id);
    const kind = tab?.shortcut;
    if (!tab || tab.stopped || !kind || kind === "run") return;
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
        log: log
          .replace(/https?:\/\/[^\s]+/gi, "[URL]")
          .replaceAll(tab.root, ".")
          .replaceAll(tab.root.replaceAll("/", "\\"), "."),
      });
    project.set(tab.root, checks);
    results.set(tab.project, project);
  }
  return { finished, results };
}

function ServiceLink({
  tab,
  notify,
  close,
}: {
  tab: TerminalTab;
  notify: (message: string) => void;
  close?: () => void;
}) {
  const origin = tab.origin!;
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
  tabs,
  checks,
  activate,
  notify,
}: {
  tabs: TerminalTab[];
  checks?: Results;
  activate: (id: string) => void;
  notify: (message: string) => void;
}) {
  const [selected, select] = useState<Failure>();
  const live = Array.from(
    new Map(
      tabs
        .filter((t) => t.origin && !t.stopped && t.exit == null)
        .map((t) => [t.origin, t]),
    ).values(),
  );
  const failures = Array.from(checks?.values() || []);
  if (!live.length && !failures.length) return null;
  return (
    <>
      {live.length > 1 ? (
        <Pop title="Open local server" label={"Servers (" + live.length + ")"}>
          {(close) => (
            <div className="launchList">
              {live.map((t) => (
                <ServiceLink key={t.id} tab={t} close={close} notify={notify} />
              ))}
            </div>
          )}
        </Pop>
      ) : (
        live[0] && <ServiceLink tab={live[0]} notify={notify} />
      )}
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
          onClick={() =>
            tabs.some((t) => t.id === f.id) ? activate(f.id) : select(f)
          }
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
            <pre className="recentOutput">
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
