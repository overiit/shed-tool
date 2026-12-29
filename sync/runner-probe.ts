import { accessSync, constants, statSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { powerShellScript } from "./action-shell";
import { knownTools, type BuildCheck } from "./runner-check";

function usable(path: string, kind: "file" | "folder" | "checkout") {
  try {
    const info = statSync(path);
    if (
      kind === "file"
        ? !info.isFile()
        : kind === "folder"
          ? !info.isDirectory()
          : !info.isFile() && !info.isDirectory()
    )
      return false;
    accessSync(
      path,
      kind === "file"
        ? constants.X_OK
        : kind === "folder"
          ? constants.W_OK | constants.X_OK
          : constants.R_OK,
    );
    return true;
  } catch {
    return false;
  }
}
function space(path: string): BuildCheck["disk"] {
  try {
    const disk = statfsSync(path);
    const bytes = disk.bsize * disk.bavail;
    if (!Number.isFinite(bytes) || bytes < 0 || disk.bsize <= 0)
      return "unknown";
    return bytes < 2 * 1024 ** 3 ? "low" : "ok";
  } catch {
    return "unknown";
  }
}
export function probeRunner(
  repo: string,
  worker: string,
  commands: Iterable<string>,
): BuildCheck {
  const windows = process.platform === "win32";
  const found = (name: string) => {
    try {
      return !!Bun.which(name);
    } catch {
      return false;
    }
  };
  const temp = tmpdir();
  const tools = Array.from(commands, (command) => {
    if (windows && powerShellScript(command)) {
      if (found("pwsh.exe")) return { name: "pwsh" as const, found: true };
      return {
        name: "powershell" as const,
        found: usable(
          join(
            process.env.SystemRoot || "",
            "System32/WindowsPowerShell/v1.0/powershell.exe",
          ),
          "file",
        ),
      };
    }
    const token = command.trim().split(/\s+/, 1)[0];
    const name = knownTools.find(
      (t) =>
        t ===
        (windows ? token.toLowerCase().replace(/\.(exe|cmd|bat)$/, "") : token),
    );
    if (!name) return null;
    return { name, found: found(token) };
  });
  return {
    git: found("git"),
    lfs: found("git-lfs"),
    checkout: usable(join(repo, ".git"), "checkout"),
    helper: usable(worker, "file"),
    temporary: usable(temp, "folder"),
    disk: space(temp),
    tools,
  };
}
