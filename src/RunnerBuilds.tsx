import { useEffect, useId, useRef, useState } from "react";
import { Clipboard, Download, PackageOpen, Plus, Trash2 } from "lucide-react";
import { endpoint, type Config } from "../sync/client";
import { runnerCall, outputPath, type RunnerBuild } from "../sync/runner-api";
import type { Entry } from "./state";
import { saveBuild } from "./save-build";
import { confirmAction } from "./confirm";
import { setupTip } from "./build-help";
import { searchText } from "./search";

export type JobSpec = { name: string; command: string; output: string };
export function actionArgs(specs: JobSpec[]) {
  const names = new Set<string>();
  return specs.flatMap(({ name, command, output }) => {
    name = name.trim();
    command = command.trim();
    output = output.trim();
    if (
      !name ||
      name.length > 64 ||
      name.includes("=") ||
      !command ||
      /[\r\n]/.test(command)
    )
      throw Error("Give each action a name without = and a single command.");
    if (names.has(name))
      throw Error("Choose a different name for each action.");
    names.add(name);
    if (output)
      try {
        output = outputPath(output);
      } catch {
        throw Error("Fix the highlighted output path before starting.");
      }
    return [
      "--action",
      name + "=" + command,
      ...(output ? ["--output", name + "=" + output] : []),
    ];
  });
}

export function HostActions({
  entries,
  specs,
  update,
}: {
  entries: Entry[];
  specs?: JobSpec[];
  update: (actions?: JobSpec[]) => void;
}) {
  const actions = entries.filter((a) => a.type === "action" && !a.deleted);
  const fieldId = useId();
  const list = specs ?? [];
  const add = (item?: Pick<Entry, "title" | "body">) =>
    update([
      ...list,
      { name: item?.title ?? "", command: item?.body ?? "", output: "" },
    ]);
  return (
    <section className="runnerSettings">
      <strong>Build and test commands</strong>
      <p>
        {specs
          ? list.length
            ? "Pairing saves only these commands. Restarting keeps other saved actions."
            : "Starting will remove saved actions."
          : "Try a Git check or add a project command. To restart with saved actions, stop the runner and leave this empty."}
      </p>
      {list.map((spec, i) => {
        const set = (key: keyof JobSpec, value: string) =>
          update(list.map((s, n) => (n === i ? { ...s, [key]: value } : s)));
        let warning = "";
        if (spec.output.trim()) {
          try {
            outputPath(spec.output.trim());
          } catch (e) {
            warning =
              e instanceof Error
                ? e.message
                : "Choose a folder or ZIP inside the project.";
          }
        }
        return (
          <fieldset key={i}>
            <div className="row">
              <label className="grow">
                Action name
                <input
                  maxLength={64}
                  value={spec.name}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder="Build for Windows"
                />
              </label>
              <button
                title="Remove action"
                onClick={() =>
                  update(
                    list.length === 1
                      ? undefined
                      : list.filter((_, n) => n !== i),
                  )
                }
              >
                <Trash2 />
              </button>
            </div>
            <label>
              Command
              <input
                value={spec.command}
                onChange={(e) => set("command", e.target.value)}
                placeholder="Run your build script"
              />
            </label>
            <small>{setupTip(spec.command)}</small>
            <label>
              Output folder or ZIP (optional)
              <input
                value={spec.output}
                aria-invalid={!!warning}
                aria-describedby={fieldId + i}
                onChange={(e) => set("output", e.target.value)}
                placeholder="build/windows"
              />
            </label>
            <small id={fieldId + i} data-invalid={!!warning} aria-live="polite">
              {warning ||
                (spec.output.trim()
                  ? "The command must create this folder or ZIP. Add the output path to .gitignore and exclude credentials, links and hidden files."
                  : "No download. Only logs and changes return. For a downloadable build, enter the new folder or ZIP this command creates.")}
            </small>
          </fieldset>
        );
      })}
      <div className="row wrap">
        <button
          className="outline"
          disabled={list.length >= 32}
          onClick={() => add()}
        >
          <Plus />
          Add command
        </button>
        {!list.length && (
          <button
            className="outline"
            onClick={() => add({ title: "Check", body: "git status --short" })}
          >
            Add Git check
          </button>
        )}
        {actions.length > 0 && (
          <select
            aria-label="Use project action"
            disabled={list.length >= 32}
            value=""
            onChange={(e) => {
              const a = actions.find((a) => a.id === e.target.value);
              if (a) add(a);
            }}
          >
            <option value="">From project actions</option>
            {actions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        )}
        <button onClick={() => update(specs ? undefined : [])}>
          {specs ? "Keep saved actions" : "Clear saved actions"}
        </button>
      </div>
    </section>
  );
}

export function RecentBuilds({
  config,
  refresh,
  job,
}: {
  config: Config;
  refresh: number;
  job?: string;
}) {
  const [builds, set] = useState<RunnerBuild[]>(),
    [query, search] = useState(""),
    [loadError, report] = useState(""),
    [attempt, retry] = useState(0),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [link, show] = useState<{ url: string; id: string }>();
  useEffect(() => {
    const abort = new AbortController();
    let timer: number;
    const poll = () =>
      runnerCall<RunnerBuild[]>(
        config,
        job ? "builds?job=" + encodeURIComponent(job) : "builds",
        undefined,
        abort.signal,
      )
        .then((result) => {
          if (!abort.signal.aborted) {
            set(job ? result.filter((row) => row.id === job) : result);
            report("");
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted)
            report(
              "Could not load builds. Check the server version and connection. " +
                String(e),
            );
        })
        .finally(() => {
          if (!abort.signal.aborted && !job)
            timer = window.setTimeout(poll, 5000);
        });
    void poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [config, refresh, job, attempt]);
  const active = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState<{ name: string; percent: number }>();
  useEffect(() => () => active.current?.abort(), [config]);
  async function download(build: RunnerBuild) {
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    warn("");
    setSaving({ name: build.name, percent: 0 });
    try {
      if (
        await saveBuild(config, build, controller.signal, (percent) =>
          setSaving({ name: build.name, percent }),
        )
      )
        warn("Saved and verified " + build.name + ".");
    } catch (e) {
      if (
        controller.signal.aborted ||
        (e instanceof DOMException && e.name === "AbortError")
      )
        warn("Download cancelled.");
      else warn(String(e));
    } finally {
      active.current = null;
      setSaving(undefined);
      wait(false);
    }
  }
  async function share(build: RunnerBuild) {
    if (
      !(await confirmAction(
        "Create a 24-hour playtest link for " +
          build.name +
          "? Anyone with this link can download the ZIP without signing in. You can revoke it under Share a playtest.",
      ))
    )
      return;
    wait(true);
    warn("");
    show(undefined);
    try {
      const { token } = await runnerCall(config, "link", {
        id: build.id,
        days: 1,
      });
      if (!/^[\w-]{43}$/.test(token)) throw Error("Invalid playtest link.");
      show({
        id: build.id,
        url: endpoint(config.url) + "/v1/playtests/" + token,
      });
    } catch (e) {
      warn(String(e));
    } finally {
      wait(false);
    }
  }
  const visible = builds?.filter(
    (b) => !query.trim() || searchText(b.name + " " + b.revision, query),
  );
  return (
    <div className="runnerList">
      {!job && (
        <p>
          Download privately for up to 24 hours. Create a playtest link only
          when you want to share a build.
        </p>
      )}
      {config.url.startsWith("http:") && (
        <small>
          These links only work on this computer. Connect via HTTPS to share
          across devices.
        </small>
      )}
      {saving && (
        <section className="runnerSettings" role="status">
          <div className="row wrap">
            <strong className="grow">
              Saving {saving.name} ({saving.percent}%)
            </strong>
            <button onClick={() => active.current?.abort()}>
              Cancel download
            </button>
          </div>
          <progress
            style={{ width: "100%", accentColor: "var(--accent)" }}
            max={100}
            value={saving.percent}
          />
          <small>
            Checking each part. Stay on this page until the file is saved.
          </small>
        </section>
      )}
      {error && <p role="status">{error}</p>}
      {loadError && (
        <p role="alert">
          {loadError}{" "}
          {job && (
            <button
              onClick={() => {
                report("");
                retry(attempt + 1);
              }}
            >
              Retry
            </button>
          )}
        </p>
      )}
      {!loadError && !builds && <small>Loading builds...</small>}
      {builds?.length === 0 && (
        <p>
          {job
            ? "This private download has expired, was removed or is no longer available to your account."
            : "No builds yet. Run a command with an output folder on a paired device."}
        </p>
      )}
      {!job && ((builds?.length ?? 0) > 1 || query) && (
        <input
          role="searchbox"
          aria-label="Find a build"
          placeholder="Find a build, device or revision"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      )}
      {!!builds?.length && !visible?.length && (
        <p>
          No matching builds.{" "}
          <button onClick={() => search("")}>Show all</button>
        </p>
      )}
      {visible?.map((build) => (
        <section key={build.id} className="runnerCard">
          <div className="row wrap">
            <PackageOpen />
            <div className="grow">
              <strong>{build.name}</strong>
              <small>{build.revision}</small>
            </div>
            <button
              className="outline"
              disabled={busy}
              onClick={() => download(build)}
            >
              <Download />
              Save ZIP as...
            </button>
            <button
              className="outline"
              disabled={busy}
              onClick={() => share(build)}
            >
              Create link
            </button>
            <button
              disabled={busy}
              title="Remove private build"
              onClick={async () => {
                if (
                  !(await confirmAction(
                    "Remove " +
                      build.name +
                      " from recent builds? Shared playtest links stay active until revoked or expired.",
                  ))
                )
                  return;
                wait(true);
                try {
                  await runnerCall(config, "remove-build", { id: build.id });
                  set((prev) => prev?.filter((b) => b.id !== build.id));
                } catch (e) {
                  warn(String(e));
                } finally {
                  wait(false);
                }
              }}
            >
              <Trash2 />
            </button>
          </div>
          <small>
            {build.bytes < 1024
              ? build.bytes + " bytes"
              : build.bytes < 1048576
                ? (build.bytes / 1024).toFixed(1) + " KiB"
                : (build.bytes / 1048576).toFixed(2) + " MiB"}{" "}
            / Available until {new Date(build.expires).toLocaleString()}
          </small>
          {link?.id === build.id && (
            <div className="row">
              <input
                aria-label="Playtest link"
                className="grow"
                readOnly
                value={link.url}
                onFocus={(e) => e.target.select()}
              />
              <button
                onClick={() =>
                  navigator.clipboard.writeText(link.url).then(
                    () => warn("Link copied"),
                    () => warn("Select the link and copy it manually."),
                  )
                }
              >
                <Clipboard />
                Copy
              </button>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
