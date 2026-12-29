import { fileCommand, fileHelp } from "./file-cli";
import { doctor } from "./doctor";
import { slug } from "../src/slug";
import { spawn, execFileSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { parseArgs } from "node:util";
const windows = process.platform === "win32";
const bin = dirname(process.execPath);
const name = (part: string) =>
  "shed" + (part ? "-" + part : "") + (windows ? ".exe" : "");
const exe = (part: string) => join(bin, name(part));
const [cmd, ...args] = process.argv.slice(2);
const help = `Shed / local Git and agent tools

shed desktop                     Open the desktop
shed install [--no-path]         Install this package for the current user
shed sync [--data DIR] [--port N] [--host HOST] [--project NAME]
shed runner --server URL --repo DIR [--pair CODE] [--action NAME=COMMAND]
${fileHelp}
shed doctor [--json]             Diagnose local setup
shed accounts                    Check local CLI sessions
shed ask [--claude] [--read-only] [--subagents] [--model MODEL] [--effort LEVEL] PROMPT
shed new TITLE                   Start from the local primary branch
shed checkpoint [MESSAGE]        Save a reversible checkpoint
shed restore ID                  Restore a checkpoint
shed repo OP [JSON]              Use a native repository operation
shed status | log | diff | ...   Other commands go to Git unchanged
shed git ARGS                    Explicit Git pass-through

Run from the project directory. Agent and repository operations write JSON lines.`;
function install() {
  const dir = windows
    ? join(
        process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"),
        "Shed",
        "bin",
      )
    : join(homedir(), ".local", "bin");
  mkdirSync(dir, { recursive: true });
  const staged: {
    dest: string;
    tmp: string;
    backup: string;
    installed: boolean;
    moved: boolean;
  }[] = [];
  try {
    for (const part of ["desktop", "sync", "runner", "agent", ""]) {
      const dest = join(dir, name(part));
      if (resolve(exe(part)) === resolve(dest)) continue;
      const tmp = dest + "." + randomUUID();
      staged.push({
        dest,
        tmp,
        backup: tmp + ".old",
        installed: false,
        moved: false,
      });
      copyFileSync(exe(part), tmp);
      if (!windows) chmodSync(tmp, 0o755);
    }
    for (const item of staged) {
      if (existsSync(item.dest)) {
        renameSync(item.dest, item.backup);
        item.moved = true;
      }
      renameSync(item.tmp, item.dest);
      item.installed = true;
    }
  } catch (err) {
    for (const item of staged.reverse()) {
      try {
        if (item.installed) rmSync(item.dest);
        if (item.moved) renameSync(item.backup, item.dest);
        rmSync(item.tmp, { force: true });
      } catch (e) {
        console.error("Check installation backup", item.backup, String(e));
      }
    }
    throw err;
  }
  for (const item of staged)
    if (item.moved) {
      try {
        rmSync(item.backup);
      } catch {
        console.warn(
          "Remove previous binary after closing Shed: " + item.backup,
        );
      }
    }
  if (!args.includes("--no-path")) {
    if (windows)
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          '$ErrorActionPreference="Stop";$k=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Environment");try{$p=$k.GetValue("Path","",[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames);if(($p -split ";") -notcontains $env:SHED_BIN){$k.SetValue("Path",($env:SHED_BIN+";"+$p),[Microsoft.Win32.RegistryValueKind]::ExpandString)}}finally{$k.Dispose()}',
        ],
        { env: { ...process.env, SHED_BIN: dir }, windowsHide: true },
      );
    else {
      const profile = join(
        homedir(),
        process.env.SHELL?.endsWith("zsh")
          ? ".zprofile"
          : existsSync(join(homedir(), ".bash_profile"))
            ? ".bash_profile"
            : ".profile",
      );
      const entry = 'export PATH="$HOME/.local/bin:$PATH"';
      if (
        !existsSync(profile) ||
        !readFileSync(profile, "utf8").includes(entry)
      )
        appendFileSync(profile, "\n" + entry + "\n");
    }
  }
  console.log(
    "Installed in " +
      dir +
      ". Sign in again or open a fresh login shell to run shed.",
  );
}
async function run(
  file: string,
  params: string[],
  input?: object,
  env = process.env,
) {
  const child = spawn(file, params, {
    detached: !!input,
    windowsHide: !!input,
    stdio: [input ? "pipe" : "inherit", "inherit", "inherit"],
    env,
  });
  if (input) child.stdin!.write(JSON.stringify(input) + "\n");
  let cancelled = false;
  const forward = () => {
    if (!input) return;
    if (cancelled) return;
    cancelled = true;
    if (child.stdin?.writable) child.stdin.end('{"cancel":true}\n');
  };
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
  const listeners = signals.map((signal) => ({
    signal,
    handler: () => {
      if (input) forward();
      else if (signal !== "SIGINT" && !windows) child.kill(signal);
    },
  }));
  for (const { signal, handler } of listeners) process.on(signal, handler);
  const [code] = await once(child, "exit");
  for (const { signal, handler } of listeners) process.off(signal, handler);
  process.exitCode = cancelled ? 130 : (code ?? 1);
}
function repo(op: string, body: object) {
  return JSON.parse(
    execFileSync(
      exe("agent"),
      ["--repo", process.cwd(), "--local", "--git", op],
      {
        input: JSON.stringify(body) + "\n",
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      },
    ),
  );
}
async function main() {
  if (["--help", "help", "-h"].includes(cmd)) return console.log(help);
  if (cmd === "doctor") return doctor(args);
  if (["files", "read", "search", "edit"].includes(cmd))
    return fileCommand(exe("agent"), cmd, args);
  if (cmd === "install") return install();
  if (!cmd || cmd === "desktop") return run(exe("desktop"), args);
  if (cmd === "runner") return run(exe("runner"), args);
  if (cmd === "sync") {
    const { values } = parseArgs({
      args,
      options: {
        host: { type: "string" },
        port: { type: "string" },
        data: { type: "string" },
        project: { type: "string" },
        help: { type: "boolean" },
      },
    });
    if (values.help) return console.log(help);
    const env = { ...process.env };
    for (const [k, v] of Object.entries(values))
      if (typeof v === "string") env["SHED_" + k.toUpperCase()] = v;
    return run(exe("sync"), [], undefined, env);
  }
  if (cmd === "accounts") return run(exe("agent"), ["--status"]);
  if (
    cmd === "repo" ||
    cmd === "checkpoint" ||
    cmd === "restore" ||
    cmd === "new"
  ) {
    if (cmd === "new") {
      const name = slug(
        args.join(" "),
        repo("status", {}).branches.map((b: { name: string }) => b.name),
      );
      return console.log(JSON.stringify(repo("worktree", { name })));
    }
    const result =
      cmd === "repo"
        ? repo(args[0], JSON.parse(args[1] || "{}"))
        : repo(
            cmd,
            cmd === "restore"
              ? { id: args[0] }
              : { message: args.join(" ") || "Manual checkpoint" },
          );
    return console.log(JSON.stringify(result));
  }
  if (cmd === "ask") {
    const { values: v, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        claude: { type: "boolean" },
        "read-only": { type: "boolean" },
        subagents: { type: "boolean" },
        model: { type: "string" },
        effort: { type: "string" },
      },
    });
    const prompt = positionals.join(" ");
    if (!prompt.trim()) throw Error("Enter a prompt.");
    if (!v["read-only"])
      console.log(
        JSON.stringify({
          checkpoint: repo("checkpoint", { message: "Before CLI request" }),
        }),
      );
    return run(exe("agent"), ["--repo", process.cwd()], {
      id: randomUUID(),
      provider: v.claude ? "claude" : "codex",
      prompt,
      readOnly: v["read-only"] || false,
      subagents: v.subagents || false,
      model: v.model,
      effort: v.effort,
    });
  }
  return run("git", cmd === "git" ? args : [cmd, ...args]);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
