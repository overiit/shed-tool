import { useEffect, useState } from "react";
import { Clipboard, Download, PackageOpen, Plus, Trash2 } from "lucide-react";
import { endpoint, request, type Config } from "../sync/client";
import { runnerCall, outputPath, type RunnerBuild } from "../sync/runner-api";
import type { Entry } from "./state";
import { confirmAction } from "./confirm";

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
    return [
      "--action",
      name + "=" + command,
      ...(output ? ["--output", name + "=" + outputPath(output)] : []),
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
  const list = specs ?? [];
  const add = (item?: Entry) =>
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
            ? "Starting saves these commands and replaces matching names. Other actions stay available."
            : "Starting will remove saved actions."
          : "Stop your runner before changing commands. Leave this empty to keep saved actions."}
      </p>
      {list.map((spec, i) => {
        const set = (key: keyof JobSpec, value: string) =>
          update(list.map((s, n) => (n === i ? { ...s, [key]: value } : s)));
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
            <label>
              Output folder or ZIP (optional)
              <input
                value={spec.output}
                onChange={(e) => set("output", e.target.value)}
                placeholder="build/windows"
              />
            </label>
            <small>
              Choose a new, Git-ignored path. All files inside it will be
              uploaded. Leave blank for logs and changes only.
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
}: {
  config: Config;
  refresh: number;
}) {
  const [builds, set] = useState<RunnerBuild[]>(),
    [loadError, report] = useState(""),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [link, show] = useState<{ url: string; id: string }>();
  useEffect(() => {
    const abort = new AbortController();
    let timer: number;
    const poll = () =>
      runnerCall<RunnerBuild[]>(config, "builds", undefined, abort.signal)
        .then((result) => {
          if (!abort.signal.aborted) {
            set(result);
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
          if (!abort.signal.aborted) timer = window.setTimeout(poll, 5000);
        });
    void poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [config, refresh]);
  async function download(build: RunnerBuild) {
    wait(true);
    warn("");
    try {
      const picker = (
        window as Window & {
          showSaveFilePicker?: (options: {
            suggestedName: string;
          }) => Promise<FileSystemFileHandle>;
        }
      ).showSaveFilePicker;
      if (!picker && build.bytes > 512 * 1024 * 1024)
        throw Error(
          "This browser cannot save a large download. Create a playtest link to download in another browser.",
        );
      const handle = picker
        ? await picker.call(window, { suggestedName: build.name })
        : undefined;
      const response = await request(
        endpoint(config.url) + "/v1/runners/download",
        { method: "POST", body: JSON.stringify({ id: build.id }) },
        config.key,
        undefined,
        1800000,
      );
      if (handle && response.body)
        await response.body.pipeTo(await handle.createWritable());
      else {
        const zip = await response.blob();
        if (zip.size !== build.bytes)
          throw Error("Incomplete download. Please retry.");
        const link = document.createElement("a");
        link.download = build.name;
        link.href = URL.createObjectURL(zip);
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        warn(String(e));
    } finally {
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
  return (
    <div className="runnerList">
      <p>
        Download privately for up to 24 hours. Create a playtest link only when
        you want to share a build.
      </p>
      {config.url.startsWith("http:") && (
        <small>
          These links only work on this computer. Connect via HTTPS to share
          across devices.
        </small>
      )}
      {loadError && <p role="alert">{loadError}</p>}
      {!loadError && !builds && <small>Loading builds...</small>}
      {builds?.length === 0 && (
        <p>
          No builds yet. Run a command with an output folder on a paired device.
        </p>
      )}
      {builds?.map((build) => (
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
              Download ZIP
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
            {(build.bytes / 1048576).toFixed(2)} MiB / Available until{" "}
            {new Date(build.expires).toLocaleString()}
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
      {error && <p role="status">{error}</p>}
    </div>
  );
}
