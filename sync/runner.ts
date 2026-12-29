import { probeRunner } from "./runner-probe";
import { archiveOutput, freshOutput, sendBuild } from "./runner-build";
import { powerShellScript } from "./action-shell";
import {
  spawn,
  execFileSync,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdtempSync,
  realpathSync,
  existsSync,
  lstatSync,
  statSync,
  rmSync,
} from "node:fs";
import {
  join,
  basename,
  dirname,
  resolve,
  relative,
  isAbsolute,
} from "node:path";
import { hostname, homedir, tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { endpoint, HttpError, checkServer } from "./client";
import { APP_VERSION, PROTOCOL, describeVersion } from "./version";
import { isText, type RunnerStage } from "./protocol";
import { runnerAccounts } from "./runner-accounts";
import { validScope, allowed } from "./runner-scope";
import {
  runnerCall,
  outputPath,
  type RunnerJob,
  type Snapshot,
} from "./runner-api";

export function sameDirectory(a: string, b: string) {
  if (relative(realpathSync(a), realpathSync(b)) === "") return true;
  if (!windows) return false;
  const left = statSync(a, { bigint: true });
  const right = statSync(b, { bigint: true });
  return !!left.ino && left.ino === right.ino && left.dev === right.dev;
}

const help =
  "shed-runner --server URL --repo PATH [--pair-stdin] [--allow actions|agents|both] [--name NAME] [--action NAME=COMMAND] [--output NAME=PATH] [--clear-actions] [--account MEMBER_ID:codex=NAME] [--clear-accounts] [--worker PATH] [--timeout SECONDS] [--once]\nStart only on a trusted machine with an existing checkout. Runners dial out to sync. Each job runs in a disposable Git worktree with this user's permissions. Actions are defined here, never by the client. After pairing, confirm the runner ID in server settings. Repeat --action to offer build or test commands. Add --output for a new, ignored build folder or ZIP. Stop before changing actions. Use --allow actions for builds and tests without Codex or Claude. Keep the bundled shed-agent helper installed for Git changes. For agent work, repeat --account to replace all mappings for codex and claude. Sign in here using shed-agent --login codex --account NAME. Use owner for the server owner.";
const windows = process.platform === "win32";
const environment = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^SHED_(?!FIXTURE$)/i.test(key),
  ),
);
const bounded = (line: string) =>
  line
    .replace(
      /(?:authorization:|bearer |token[=:]|password[=:]|api[_-]?key[=:]|sk-(?:proj-|ant-)).*/gi,
      "[redacted]",
    )
    .replaceAll(homedir(), "~")
    .slice(0, 8000);
const max = 48 * 1024 * 1024;
const gitTimeout = Number(process.env.SHED_GIT_TIMEOUT_SECONDS || 600) * 1000;
export const runGitProcess = (
  file: string,
  args: string[],
  cwd: string,
  input?: string,
  signal?: AbortSignal,
) =>
  new Promise<string>((resolve, reject) => {
    signal?.throwIfAborted();
    const proc = spawn(file, args, {
      cwd,
      detached: !windows,
      windowsHide: true,
      env: { ...environment, GIT_TERMINAL_PROMPT: "0" },
    });
    let issue = "",
      size = 0;
    const chunks: Buffer[] = [];
    const halt = (message: string) => {
      if (!issue) {
        issue = message;
        stop(proc, false);
      }
    };
    const abort = () => halt("Git cancelled");
    const timer = setTimeout(
      () => halt("Git timed out"),
      Number.isSafeInteger(gitTimeout) &&
        gitTimeout > 0 &&
        gitTimeout <= 2147483647
        ? gitTimeout
        : 600000,
    );
    signal?.addEventListener("abort", abort, { once: true });
    proc.stdout.on("data", (data: Buffer) => {
      size += data.length;
      if (size > max) halt("Git output exceeded the limit");
      else chunks.push(data);
    });
    let lfs = false;
    proc.stderr.on("data", (data: Buffer) => {
      if (file === "git" && !lfs && /git-lfs|lfs smudge/i.test(data.toString()))
        lfs = true;
    });
    proc.once("error", (err) => {
      issue = err.message;
    });
    let drain: ReturnType<typeof setTimeout> | undefined;
    proc.once("exit", () => {
      const close = () => {
        proc.stdout.destroy();
        proc.stderr.destroy();
        proc.stdin.destroy();
      };
      if (issue) close();
      else drain = setTimeout(close, 1000);
    });
    proc.once("close", (code) => {
      clearTimeout(drain);
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      const output = Buffer.concat(chunks).toString();
      const stdout = args.includes("-z") ? output : output.trim();
      if (issue || code !== 0)
        reject(
          Object.assign(
            Error(
              issue ||
                (lfs
                  ? "Git LFS could not load an asset. Check the runner's Git LFS installation, remote access and pushed objects."
                  : "Git failed"),
            ),
            {
              stdout,
              status: issue ? undefined : code,
            },
          ),
        );
      else resolve(stdout);
    });
    proc.stdin.on("error", () => {});
    proc.stdin.end(input);
  });
const git = (cwd: string, ...args: string[]) => runGitProcess("git", args, cwd);
const workerGit = async (
  worker: string,
  root: string,
  op: string,
  args: object = {},
  signal?: AbortSignal,
) => {
  try {
    return JSON.parse(
      await runGitProcess(
        worker,
        ["--repo", root, "--git", op],
        root,
        JSON.stringify(args) + "\n",
        signal,
      ),
    ) as Snapshot;
  } catch (e) {
    if (e instanceof Error && e.message === "Git timed out") throw e;
    const stdout = (e as { stdout?: string }).stdout;
    let message = "Git operation failed on runner.";
    try {
      message = JSON.parse(stdout || "{}").error || message;
    } catch {}
    throw Error(message);
  }
};

function stop(proc: ChildProcessWithoutNullStreams, agent: boolean) {
  if (proc.exitCode !== null || !proc.pid) return;
  if (agent) proc.stdin.write('{"cancel":true}\n');
  const terminate = () => {
    if (proc.exitCode !== null || !proc.pid) return;
    try {
      if (windows)
        execFileSync(
          join(process.env.SystemRoot!, "System32/taskkill.exe"),
          ["/F", "/T", "/PID", String(proc.pid)],
          { windowsHide: true, stdio: "ignore" },
        );
      else process.kill(-proc.pid, "SIGKILL");
    } catch {
      proc.kill("SIGKILL");
    }
  };
  if (agent) setTimeout(terminate, 5000).unref();
  else terminate();
}

async function execute(
  work: RunnerJob,
  worker: string,
  root: string,
  actions: Map<string, string>,
  signal: AbortSignal,
  event: (value: any) => void,
) {
  signal.throwIfAborted();
  const agent = work.kind === "agent";
  const command = actions.get(work.action || "");
  if (!agent && !command) throw Error("Unavailable action.");
  const script = windows && !agent && powerShellScript(command);
  const proc = spawn(
    agent
      ? worker
      : windows
        ? script
          ? (Bun.which("pwsh.exe") ??
            join(
              process.env.SystemRoot!,
              "System32/WindowsPowerShell/v1.0/powershell.exe",
            ))
          : join(process.env.SystemRoot!, "System32/cmd.exe")
        : "/bin/sh",
    agent
      ? ["--repo", root]
      : windows
        ? script
          ? ["-NoLogo", "-NoProfile", "-Command", script]
          : ["/d", "/s", "/c", '"' + command! + '"']
        : ["-c", command!],
    {
      cwd: root,
      windowsHide: true,
      windowsVerbatimArguments: windows && !agent && !script,
      detached: !windows,
      env:
        agent && process.env.SHED_ACCOUNTS
          ? { ...environment, SHED_ACCOUNTS: process.env.SHED_ACCOUNTS }
          : environment,
    },
  );
  const cancel = () => stop(proc, agent);
  signal.addEventListener("abort", cancel, { once: true });
  proc.stdin.on("error", () => {});
  if (agent)
    proc.stdin.write(JSON.stringify({ ...work.request, id: work.id }) + "\n");
  else proc.stdin.end();
  let result: any;
  const stdout = createInterface({ input: proc.stdout });
  const stderr = createInterface({ input: proc.stderr });
  const consume = async (lines: AsyncIterable<string>, protocol = false) => {
    for await (const line of lines) {
      if (!protocol) {
        event({ type: "tool", text: bounded(line) });
        continue;
      }
      try {
        const v = JSON.parse(line);
        if (v.type === "result") result = v.result;
        else if (v.type === "failure")
          result = { error: bounded(String(v.error)) };
        else if (typeof v.text === "string") {
          const { type, text, status, usage, callId, exitCode, detail } = v;
          event({
            type,
            text: bounded(text),
            status,
            usage,
            callId,
            exitCode,
            detail: typeof detail === "string" ? bounded(detail) : undefined,
          });
        }
      } catch {
        event({ type: "error", text: "Malformed agent output." });
      }
    }
  };
  let grace: ReturnType<typeof setTimeout> | undefined;
  try {
    const [[status]] = await Promise.all([
      once(proc, "exit").then((result) => {
        grace = setTimeout(() => {
          stdout.close();
          stderr.close();
          proc.stdout.destroy();
          proc.stderr.destroy();
          proc.stdin.destroy();
        }, 1000);
        return result;
      }),
      consume(stdout, agent),
      consume(stderr),
    ]);
    signal.throwIfAborted();
    if (!agent)
      return status === 0
        ? { text: work.action + " completed." }
        : { error: work.action + " exited with code " + status };
    if (!result) throw Error("Agent exited without a result.");
    const media = [];
    let budget = 12 * 1024 * 1024;
    for (const file of result.media ?? []) {
      try {
        const actual = realpathSync(file);
        const path = relative(root, actual);
        if (
          !path ||
          path.startsWith("..") ||
          isAbsolute(path) ||
          path.split(/[\\/]/).includes(".git")
        )
          continue;
        const size = statSync(actual).size;
        if (size > budget) {
          event({
            type: "warning",
            text: "Preview too large: " + basename(path),
          });
          continue;
        }
        media.push({
          name: basename(path),
          data: readFileSync(actual, "base64"),
        });
        budget -= size;
      } catch {
        event({ type: "warning", text: "Generated media unavailable." });
      }
    }
    return { ...result, media };
  } finally {
    clearTimeout(grace);
    signal.removeEventListener("abort", cancel);
  }
}

async function runJob(
  config: { url: string; key: string },
  work: RunnerJob,
  repo: string,
  worker: string,
  actions: Map<string, string>,
  outputs: Map<string, string>,
  parent: AbortSignal,
  timeout: number,
  sender: string,
  accounts: ReturnType<typeof runnerAccounts>,
  reuse: boolean,
) {
  const controller = new AbortController();
  const limit = timeout ? AbortSignal.timeout(timeout * 1000) : null;
  const signal = AbortSignal.any([
    controller.signal,
    parent,
    ...(limit ? [limit] : []),
  ]);
  const events: any[] = [];
  let bytes = 0,
    dropped = false;
  const event = (v: any) => {
    const size = Buffer.byteLength(JSON.stringify(v));
    if (bytes + size > 128 * 1024) {
      if (!dropped)
        events.push({
          type: "warning",
          text: "High output rate. Some runner events were skipped.",
        });
      dropped = true;
      return;
    }
    events.push(v);
    bytes += size;
  };
  const id = work.id;
  let stage: RunnerStage = "preparing";
  let percent: number | undefined;
  const note = (text: string, next?: RunnerStage) => {
    if (next) stage = next;
    console.log(text);
    event({ type: "runner", text });
  };
  const output =
    work.kind === "action" ? outputs.get(work.action || "") : undefined;
  let preserveBuild = false,
    completedPatch: string | undefined;
  let pending: { id: string; batch: string; events: unknown[] } | undefined;
  let sending = false,
    lastSuccess = Date.now(),
    retryAt = 0,
    backoff = 500;
  async function progress() {
    if (Date.now() - lastSuccess >= 45000) controller.abort();
    if (sending || signal.aborted || Date.now() < retryAt) return;
    sending = true;
    if (!pending) {
      pending = { id, batch: randomUUID(), events: events.splice(0) };
      bytes = 0;
      dropped = false;
    }
    try {
      const r = await runnerCall(config, "progress", {
        ...pending,
        stage,
        percent,
      });
      pending = undefined;
      if (r.cancel) controller.abort();
      lastSuccess = Date.now();
      backoff = 500;
    } catch (e) {
      if (e instanceof HttpError && [401, 403, 426].includes(e.code))
        controller.abort();
      retryAt = Date.now() + backoff;
      backoff = Math.min(4000, backoff * 2);
    } finally {
      sending = false;
    }
  }
  async function finish(result: object) {
    const deadline = Date.now() + 45000;
    for (let n = 0; ; n++) {
      try {
        return await runnerCall(config, "finish", { id, result }, parent);
      } catch (e) {
        if (
          Date.now() >= deadline ||
          parent.aborted ||
          (e instanceof HttpError && e.code < 500)
        )
          throw e;
        await delay(Math.min(4000, 500 * 2 ** n, deadline - Date.now()));
      }
    }
  }
  const temp = realpathSync(tmpdir());
  const folder = mkdtempSync(join(temp, "shed-run-"));
  const timer = setInterval(progress, 500);
  const root = join(folder, "checkout");
  const prepareGit = (...args: string[]) =>
    runGitProcess("git", args, repo, undefined, signal);
  let added = false,
    retain = false;
  try {
    if (
      work.kind === "action" &&
      work.expectsZip !== undefined &&
      work.expectsZip !== !!output
    )
      throw Error(
        "Build output settings changed. Review this command in Runners.",
      );
    if (work.kind === "agent")
      work.request = accounts(sender, work.request || {});
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(work.head))
      throw Error("Invalid base commit.");
    console.log("Preparing", id, work.head.slice(0, 8));
    event({
      type: "tool",
      text: "Opening temporary workspace at " + work.head.slice(0, 8),
    });
    try {
      await prepareGit("cat-file", "-e", work.head + "^{commit}");
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof Error && e.message === "Git timed out") throw e;
      try {
        note("Fetching the missing commit from origin", "fetching");
        await prepareGit("fetch", "--no-tags", "origin");
        await prepareGit("cat-file", "-e", work.head + "^{commit}");
      } catch (e) {
        signal.throwIfAborted();
        if (e instanceof Error && e.message === "Git timed out") throw e;
        throw Error(
          "Commit unavailable on runner. Push the branch or update its checkout first.",
        );
      }
    }
    signal.throwIfAborted();
    added = true;
    await prepareGit("worktree", "add", "--detach", "--", root, work.head);
    signal.throwIfAborted();
    note("Checking the workspace files", "checking");
    const checkoutGit = (...args: string[]) =>
      runGitProcess("git", args, root, undefined, signal);
    async function cleanAction() {
      if (work.kind !== "action" || work.patch) return false;
      const state = await checkoutGit(
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=normal",
        "--ignore-submodules=none",
      );
      if (state) return false;
      const [head, tree] = (
        await checkoutGit("rev-parse", "HEAD", "HEAD^{tree}")
      ).split(/\r?\n/);
      return head === work.head && tree === work.tree;
    }
    const listAssets = () =>
      checkoutGit(
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ":(attr:filter=lfs)",
      );
    let clean = false;
    let checkedAssets: string | undefined;
    if (work.kind === "action") {
      const [flags, state, assets] = await Promise.allSettled([
        checkoutGit("ls-files", "-v", "-z"),
        cleanAction(),
        work.patch ? undefined : listAssets(),
      ]);
      signal.throwIfAborted();
      if (flags.status === "rejected") throw flags.reason;
      if (/(?:^|\0)[Sa-z] /.test(flags.value))
        throw Error(
          "Builds need a complete checkout. Pair a full clone without sparse checkout, skip-worktree or assume-unchanged flags.",
        );
      if (state.status === "rejected") throw state.reason;
      if (assets.status === "rejected") throw assets.reason;
      clean = state.value;
      if (clean) checkedAssets = assets.value;
    }
    const snapshot = work.patch
      ? await workerGit(
          worker,
          root,
          "runnerApply",
          {
            head: work.head,
            tree: await checkoutGit("rev-parse", "HEAD^{tree}"),
            patch: work.patch,
          },
          signal,
        )
      : clean
        ? work
        : await workerGit(worker, root, "runnerSnapshot", {}, signal);
    if (snapshot.head !== work.head || snapshot.tree !== work.tree)
      throw Error(
        "Workspace snapshot differs on runner. Check LFS and line endings.",
      );
    await progress();
    signal.throwIfAborted();
    async function ignored(path: string, before: boolean) {
      try {
        await checkoutGit(
          "check-ignore",
          "--",
          path,
          ...(before ? [path + "/"] : []),
        );
      } catch (e) {
        signal.throwIfAborted();
        if ((e as { status?: number }).status !== 1) throw e;
        throw Error(
          "Add " + path + " to .gitignore before building. No build was sent.",
        );
      }
    }
    if (output) {
      await freshOutput(root, output);
      await ignored(output, true);
    }
    if (work.kind === "action") {
      const assets = checkedAssets ?? (await listAssets());
      if (assets) note("Checking Git LFS assets");
      for (const name of assets.split("\0")) {
        signal.throwIfAborted();
        if (!name) continue;
        const path = join(root, name);
        const stat = lstatSync(path, { throwIfNoEntry: false });
        if (!stat?.isFile() || stat.size > 1024) continue;
        if (
          /^version https:\/\/(?:git-lfs\.github\.com|hawser\.github\.com)\/spec\/v1\r?\n(?:ext-.*\n)*oid sha256:[a-f0-9]{64}\r?\nsize [0-9]+\s*$/.test(
            readFileSync(path, "utf8"),
          )
        )
          throw Error(
            "Git LFS content is missing on this runner. Push large files, check LFS downloads and exclusions on the runner and retry.",
          );
      }
    }
    retain = true;
    stage = "running";
    if (work.kind === "action") note("Running " + work.action);
    const started = Date.now();
    const result = await execute(work, worker, root, actions, signal, event);
    signal.throwIfAborted();
    note("Checking for changes", "collecting");
    const changes = (await cleanAction())
      ? { patch: "" }
      : await workerGit(
          worker,
          root,
          "runnerSnapshot",
          {
            baseTree: work.tree,
          },
          signal,
        );
    if (work.request?.readOnly && changes.patch)
      throw Error(
        "Read-only agent modified the runner workspace. No changes were applied.",
      );
    if (output && !result.error) completedPatch = changes.patch;
    if (output && !result.error) {
      try {
        if (!existsSync(join(root, output)))
          throw Error(
            "Build output missing: " +
              output +
              ". Check the command and output path.",
          );
        preserveBuild = true;
        await ignored(output, false);
        note("Packaging " + output, "packaging");
        const zip = await archiveOutput(
          root,
          output,
          join(folder, "build-" + work.head.slice(0, 8) + ".zip"),
          signal,
        );
        console.log("Prepared ZIP:", zip);
        stage = "uploading";
        result.build = await sendBuild(
          zip,
          config,
          id,
          signal,
          (text, uploaded) => {
            if (uploaded !== undefined) percent = uploaded;
            note(text);
          },
          reuse,
        );
        result.text =
          work.action +
          " finished in " +
          Math.max(1, Math.round((Date.now() - started) / 1000)) +
          "s. Open Runners > Recent builds within 24 hours.";
      } catch (e) {
        signal.throwIfAborted();
        result.buildError =
          e instanceof Error ? bounded(e.message) : "Build transfer failed.";
        result.text =
          "Build ZIP unavailable. " +
          result.buildError +
          (preserveBuild
            ? " See the runner terminal to recover the files."
            : "");
        event({ type: "warning", text: result.text });
      }
    }
    stage = "finishing";
    do {
      while (!signal.aborted && (sending || Date.now() < retryAt))
        await delay(50);
      await progress();
    } while (!signal.aborted && (pending || events.length));
    signal.throwIfAborted();
    const delivered = await finish({ ...result, patch: changes.patch });
    retain =
      (!!result.buildError && preserveBuild) ||
      (!!delivered.cancel && (!!changes.patch || preserveBuild));
    console.log("Finished", id);
  } catch (e) {
    const msg = limit?.aborted
      ? "Runner time limit exceeded."
      : signal.aborted
        ? "Runner stopped."
        : e instanceof Error
          ? bounded(e.message)
          : "Runner failed.";
    console.error(msg);
    if (!signal.aborted) {
      await progress();
      await finish({ error: msg }).catch(() => {});
    } else
      await runnerCall(
        config,
        "finish",
        {
          id,
          result: {
            error: msg,
            patch: limit?.aborted ? completedPatch : undefined,
          },
        },
        AbortSignal.timeout(15000),
      ).catch(() => {});
    if (retain && !preserveBuild)
      try {
        retain =
          (
            await workerGit(
              worker,
              root,
              "runnerSnapshot",
              {},
              AbortSignal.timeout(10000),
            )
          ).tree !== work.tree;
      } catch {}
  } finally {
    clearInterval(timer);
    if (added && !retain) {
      try {
        await git(repo, "worktree", "remove", "--force", "--force", "--", root);
      } catch {
        retain = existsSync(root);
      }
    }
    if (retain) console.error("Workspace retained for recovery:", root);
    else if (dirname(folder) === temp)
      try {
        rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
      } catch {
        console.error("Temporary folder still in use:", folder);
      }
  }
}

async function pairingCode() {
  const stdin = process.stdin,
    interactive = stdin.isTTY;
  if (interactive) {
    if (typeof stdin.setRawMode !== "function")
      throw Error("Use a terminal supporting hidden input.");
    stdin.setRawMode(true);
    process.stderr.write(
      "Paste the one-time pairing code, then press Enter (hidden): ",
    );
  }
  try {
    return await new Promise<string>((resolve, reject) => {
      let text = "";
      function finish(cancel = false) {
        stdin.off("data", onData);
        stdin.off("end", onEnd);
        stdin.off("error", onError);
        stdin.pause();
        if (cancel || !/^pair_[a-zA-Z0-9_-]{43}$/.test(text.trim()))
          reject(
            Error(
              "Pairing cancelled or invalid code. Get a fresh code in Settings > Runners.",
            ),
          );
        else resolve(text.trim());
      }
      const onData = (chunk: Buffer | string) => {
        for (const char of chunk.toString()) {
          if (char === "\r" || char === "\n") return finish();
          if (char === "\x03" || char === "\x04" || text.length > 128)
            return finish(true);
          if (char === "\x7f" || char === "\b") text = text.slice(0, -1);
          else text += char;
        }
      };
      const onEnd = () => finish(),
        onError = () => finish(true);
      stdin.on("data", onData).once("end", onEnd).once("error", onError);
      stdin.resume();
    });
  } finally {
    if (interactive) {
      stdin.setRawMode(false);
      process.stderr.write("\n");
    }
  }
}

export async function runRunner(argv: string[]) {
  const { values: v } = parseArgs({
    args: argv,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
      repo: { type: "string" },
      name: { type: "string" },
      server: { type: "string" },
      pair: { type: "string" },
      "pair-stdin": { type: "boolean" },
      "pair-env": { type: "boolean" },
      allow: { type: "string" },
      worker: { type: "string" },
      "state-dir": { type: "string" },
      timeout: { type: "string" },
      action: { type: "string", multiple: true },
      output: { type: "string", multiple: true },
      "clear-actions": { type: "boolean" },
      "merge-actions": { type: "boolean" },
      account: { type: "string", multiple: true },
      "clear-accounts": { type: "boolean" },
      once: { type: "boolean" },
    },
  });
  if (v.version) {
    console.log("Shed runner " + APP_VERSION + " / protocol " + PROTOCOL);
    return;
  }
  if (v.help) {
    console.log(help);
    return;
  }
  if (!v.server || !v.repo) throw Error(help);
  if ([v.pair, v["pair-stdin"], v["pair-env"]].filter(Boolean).length > 1)
    throw Error("Choose one pairing method.");
  if (v["pair-env"]) {
    v.pair = process.env.SHED_PAIR_CODE;
    delete process.env.SHED_PAIR_CODE;
    if (!v.pair) throw Error("Pairing code unavailable. Generate a new code.");
  }
  const url = endpoint(v.server);
  const repo = realpathSync(v.repo);
  const top = await git(repo, "rev-parse", "--show-toplevel").catch(() => "");
  if (!top || !sameDirectory(repo, top))
    throw Error("Select the root folder of a Git checkout.");
  const worker = resolve(
    v.worker ||
      join(dirname(process.execPath), "shed-agent" + (windows ? ".exe" : "")),
  );
  if (!existsSync(worker))
    throw Error(
      "Install the bundled shed-agent helper next to shed-runner or pass --worker. It handles workspace changes. Builds and tests do not require Codex or Claude.",
    );
  const directory = resolve(
    v["state-dir"] ||
      process.env.SHED_RUNNER_STORE ||
      join(homedir(), ".shed", "runners"),
  );
  let ancestor = directory;
  while (!existsSync(ancestor) && dirname(ancestor) !== ancestor)
    ancestor = dirname(ancestor);
  for (let parent = realpathSync(ancestor); ; parent = dirname(parent)) {
    if (sameDirectory(repo, parent))
      throw Error("Keep the runner key directory outside the Git checkout.");
    if (dirname(parent) === parent) break;
  }
  const filename = join(
    directory,
    createHash("sha256")
      .update(url + "\n" + repo)
      .digest("hex") + ".json",
  );
  const timeout = Number(v.timeout ?? 0);
  if (!Number.isSafeInteger(timeout) || timeout < 0 || timeout > 2147483)
    throw Error("--timeout expects seconds from 0 to 2147483");
  const stored = existsSync(filename)
    ? JSON.parse(readFileSync(filename, "utf8"))
    : undefined;
  if (v["pair-stdin"]) v.pair = await pairingCode();
  const limit = v.allow ?? stored?.limit ?? "both";
  if (!validScope(limit))
    throw Error("Choose --allow actions, agents or both.");
  if (!v.pair && v.allow && limit !== (stored?.limit ?? "both"))
    throw Error("Pair this device again to change its capability limit.");
  if (v["clear-actions"] && (v.action || v.output))
    throw Error("Choose --action or --clear-actions.");
  let specs: string[] =
    v.action || (v.pair || v["clear-actions"] ? [] : stored?.actions || []);
  let outputSpecs: string[] =
    v.output ||
    (v.pair || v.action || v["clear-actions"] ? [] : stored?.outputs || []);
  if (v["merge-actions"] && !v.pair) {
    if (!v.action) throw Error("Supply --action when merging saved commands.");
    const changed = new Set(v.action.map((item) => item.split("=")[0]));
    const keep = (item: string) => !changed.has(item.split("=")[0]);
    specs = [...(stored?.actions || []).filter(keep), ...specs];
    outputSpecs = [...(stored?.outputs || []).filter(keep), ...outputSpecs];
  }
  if (v.account && v["clear-accounts"])
    throw Error("Choose --account or --clear-accounts.");
  const mappings: string[] =
    v.account || (v.pair || v["clear-accounts"] ? [] : stored?.accounts || []);
  const accounts = runnerAccounts(mappings);
  if (!Array.isArray(specs) || specs.length > 32)
    throw Error("Supply up to 32 runner actions.");
  const actions = new Map<string, string>();
  for (const spec of specs) {
    const pos = typeof spec === "string" ? spec.indexOf("=") : -1;
    if (
      pos < 1 ||
      !isText(spec.slice(0, pos), 64) ||
      !spec.slice(pos + 1).trim()
    )
      throw Error("Expected --action name=command");
    if (actions.has(spec.slice(0, pos)))
      throw Error("Choose a different name for each action.");
    actions.set(spec.slice(0, pos), spec.slice(pos + 1));
  }
  const names = Array.from(actions.keys());
  if (limit === "actions" && !names.length)
    throw Error(
      "Builds and tests runners need a command. Keep saved actions or add an --action before starting.",
    );
  const outputs = new Map<string, string>();
  for (const spec of outputSpecs) {
    const pos = spec.indexOf("="),
      name = spec.slice(0, pos);
    if (pos < 1 || !actions.has(name) || outputs.has(name))
      throw Error("Use --output name=path once per configured action.");
    outputs.set(name, outputPath(spec.slice(pos + 1)));
  }
  const builds = Array.from(outputs.keys());
  function save(device: { id: string; key: string }) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = filename + "." + randomUUID();
    writeFileSync(
      temporary,
      JSON.stringify({
        id: device.id,
        key: device.key,
        limit,
        actions: specs,
        outputs: outputSpecs,
        accounts: mappings,
      }),
      { flag: "wx", mode: 0o600 },
    );
    renameSync(temporary, filename);
  }
  if (v.pair) {
    console.log(describeVersion(await checkServer(url)));
    const name =
      v.name ||
      hostname()
        .replace(/[\x00-\x1f]/g, "")
        .trim()
        .slice(0, 64) ||
      "Shed runner";
    const device = await runnerCall({ url, key: "" }, "redeem", {
      code: v.pair,
      limit,
      name,
      platform: process.platform + " / " + process.arch,
      actions: names,
      builds,
    });
    save(device);
    console.log("Approve " + name + " (" + device.id + ") in Shed on " + url);
  } else if (
    (v.action ||
      v.output ||
      v["clear-actions"] ||
      v.account ||
      v["clear-accounts"]) &&
    stored
  )
    save(stored);
  if (!existsSync(filename))
    throw Error("Pair first using the one-time code in Shed.");
  const { key } = JSON.parse(readFileSync(filename, "utf8"));
  const config = { url, key };
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on("SIGINT", cancel);
  process.on("SIGTERM", cancel);
  process.on("SIGHUP", cancel);
  let announced = false;
  let requested = false;
  let verified = !!v.pair;
  try {
    while (!controller.signal.aborted) {
      try {
        if (!verified) {
          console.log(
            describeVersion(await checkServer(url, controller.signal)),
          );
          verified = true;
        }
        const response: {
          approved: boolean;
          requestCheck?: boolean;
          pollAgain?: boolean;
          task?: RunnerJob;
          sender: string;
          reuse?: boolean;
        } = await runnerCall(
          config,
          "next",
          {
            wait: true,
            ...(announced ? {} : { actions: names, builds }),
            ...(names.length && allowed(limit, "action")
              ? {
                  checkVersion: 1,
                  checkFor: requested && announced ? names : undefined,
                  check:
                    requested && announced
                      ? probeRunner(repo, worker, actions.values())
                      : undefined,
                }
              : {}),
          },
          controller.signal,
        );
        requested =
          response.approved === true && response.requestCheck === true;
        if (!response.approved) {
          await delay(1400);
          continue;
        }
        if (!announced) {
          console.log(
            "Ready for work" + (names.length ? ": " + names.join(", ") : ""),
          );
          announced = true;
        }
        if (response.task) {
          const ack = { id: response.task.id, claim: randomUUID() };
          let accepted = false;
          for (let retry = 0; retry < 3; retry++) {
            try {
              accepted = (
                await runnerCall(config, "ack", ack, controller.signal)
              ).accepted;
              break;
            } catch (e) {
              if (controller.signal.aborted || retry === 2) throw e;
              await delay(500);
            }
          }
          if (!accepted) continue;
          if (!allowed(limit, response.task.kind)) {
            await runnerCall(
              config,
              "finish",
              {
                id: ack.id,
                result: {
                  error: "Job blocked by the device capability limit.",
                },
              },
              controller.signal,
            );
            if (v.once) break;
            continue;
          }
          await runJob(
            config,
            response.task,
            repo,
            worker,
            actions,
            outputs,
            controller.signal,
            timeout,
            response.sender,
            accounts,
            response.reuse === true,
          );
          if (v.once) break;
        } else if (response.pollAgain !== true) await delay(800);
      } catch (e) {
        if (e instanceof HttpError && [401, 403, 426].includes(e.code)) throw e;
        if (verified && !controller.signal.aborted)
          console.warn("Lost contact with sync. Reconnecting...");
        verified = false;
        announced = false;
        if (!controller.signal.aborted) await delay(2500);
      }
    }
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
    process.removeListener("SIGHUP", cancel);
  }
}
if (import.meta.main)
  runRunner(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
