import {
  accessSync,
  existsSync,
  constants,
  statSync,
  readdirSync,
  mkdtempSync,
  rmdirSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, delimiter, isAbsolute } from "node:path";
import { parseArgs } from "node:util";

type Check = { name: string; status: "ok" | "warning" | "error"; fix?: string };
function executable(path: string) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function children(dir: string) {
  try {
    return readdirSync(dir).map((entry) => join(dir, entry));
  } catch {
    return [];
  }
}
function writable(dir: string) {
  try {
    accessSync(dir, constants.W_OK | constants.R_OK | constants.X_OK);
    if (process.env.SHED_READ_ONLY !== "1") {
      const probe = mkdtempSync(join(dir, ".shed-doctor-"));
      rmdirSync(probe);
    }
    return true;
  } catch {
    return false;
  }
}
export function diagnose(
  bin = dirname(process.execPath),
  root = process.env.SHED_WORKSPACE || process.cwd(),
  temp = tmpdir(),
  env = process.env,
) {
  const checks: Check[] = [];
  const win = process.platform === "win32",
    mac = process.platform === "darwin";
  const add = (name: string, ok: boolean, fix: string, required = false) => {
    checks.push(
      ok
        ? { name, status: "ok" }
        : { name, status: required ? "error" : "warning", fix },
    );
  };
  const dirs = (env.PATH || "").split(delimiter).filter(isAbsolute);
  const has = (name: string) =>
    dirs.some((dir) =>
      (win ? [".exe", ".cmd", ".bat"] : [""]).some((ext) =>
        executable(join(dir, name + ext)),
      ),
    );
  add("git", has("git"), "Install Git, add it to PATH and restart Shed.", true);
  for (const [name, fix] of [
    [
      "bun",
      "Install Bun and run bun install --frozen-lockfile for source builds.",
    ],
    ["node", "Install Node.js LTS for desktop tests."],
    ["npm", "Include npm when installing Node.js."],
    ["cargo", "Install Rust with rustup and select the stable toolchain."],
    ["rustc", "Run rustup default stable after installing rustup."],
    ["rg", "Install ripgrep or use shed search."],
    ["gh", "Install GitHub CLI for pull requests."],
    ["git-lfs", "Install Git LFS for large assets and run git lfs install."],
    ["ffmpeg", "Install FFmpeg with libvpx for media tests."],
    [
      "codex",
      "Install Codex CLI if needed and sign in through Settings / AI accounts.",
    ],
    [
      "claude",
      "Install Claude Code if needed and sign in through Settings / AI accounts.",
    ],
  ])
    add(name + " on PATH", has(name), fix);
  for (const name of [
    "shed",
    "shed-agent",
    "shed-desktop",
    "shed-sync",
    "shed-runner",
  ]) {
    add(
      name,
      executable(join(bin, name + (win ? ".exe" : ""))),
      "Reinstall the full Shed package together and check execute permissions.",
      name === "shed-agent" || name === "shed",
    );
  }
  if (
    existsSync(join(root, "src-tauri", "Cargo.toml")) &&
    existsSync(join(root, "tools", "cli.ts"))
  ) {
    for (const dependency of [
      "typescript",
      "playwright",
      "@tauri-apps/cli",
      "react",
    ]) {
      add(
        dependency + " package",
        existsSync(join(root, "node_modules", dependency, "package.json")),
        "Run bun install --frozen-lockfile from the Shed checkout.",
      );
    }
  }
  const local = env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
  const programs = [local, env.ProgramFiles, env["ProgramFiles(x86)"]].filter(
    (p): p is string => !!p,
  );
  const browser = win
    ? programs.flatMap((p) =>
        [
          "Google/Chrome/Application/chrome.exe",
          "Microsoft/Edge/Application/msedge.exe",
        ].map((f) => join(p, f)),
      )
    : mac
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ]
      : [];
  const cache =
    env.PLAYWRIGHT_BROWSERS_PATH ||
    join(
      win
        ? local
        : mac
          ? join(homedir(), "Library/Caches")
          : env.XDG_CACHE_HOME || join(homedir(), ".cache"),
      "ms-playwright",
    );
  const playwright = children(cache).some((dir) =>
    [
      "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      "chrome-win/chrome.exe",
      "chrome-win64/chrome.exe",
      "chrome-linux/chrome",
      "chrome-linux64/chrome",
      "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
      "chrome-headless-shell-win64/chrome-headless-shell.exe",
      "chrome-headless-shell-linux64/chrome-headless-shell",
      "chrome-headless-shell-mac-arm64/chrome-headless-shell",
      "chrome-headless-shell-mac-x64/chrome-headless-shell",
      "chrome_headless_shell-win64/headless_shell.exe",
      "chrome_headless_shell-linux64/headless_shell",
    ].some((file) => executable(join(dir, file))),
  );
  add(
    "Chrome or Edge",
    browser.some(executable) ||
      [
        "chrome",
        "chromium",
        "google-chrome",
        "chromium-browser",
        "msedge",
      ].some(has),
    "Install Chrome or Edge, or set CHROMIUM for browser tests.",
  );
  add(
    "Playwright Chromium",
    env.CHROMIUM ? executable(env.CHROMIUM) : playwright,
    "Run bunx playwright install chromium or set CHROMIUM to a working executable.",
  );
  if (win) {
    add(
      "WebView2",
      programs.some((p) =>
        children(join(p, "Microsoft/EdgeWebView/Application")).some((d) =>
          executable(join(d, "msedgewebview2.exe")),
        ),
      ),
      "Install or repair Microsoft Edge WebView2 Evergreen Runtime and restart Shed.",
    );
    add(
      "C++ build tools",
      has("cl") ||
        programs.some((p) =>
          children(join(p, "Microsoft Visual Studio")).some((version) =>
            children(version).some(
              (d) => children(join(d, "VC/Tools/MSVC")).length > 0,
            ),
          ),
        ),
      "Install Visual Studio Build Tools with Desktop development with C++ and Windows SDK.",
    );
  } else if (mac) {
    add(
      "Xcode tools",
      executable("/Library/Developer/CommandLineTools/usr/bin/clang") ||
        executable("/Applications/Xcode.app/Contents/Developer/usr/bin/clang"),
      "Run xcode-select --install.",
    );
  } else {
    add(
      "WebKitGTK 4.1",
      [
        "/usr/lib",
        "/usr/lib64",
        "/usr/local/lib",
        ...children("/usr/lib").filter((p) => p.endsWith("-linux-gnu")),
      ].some((p) =>
        children(p).some((f) => f.includes("/libwebkit2gtk-4.1.so")),
      ),
      "Install WebKitGTK 4.1 from your distribution (Debian: libwebkit2gtk-4.1-0).",
    );
    add(
      "C++ compiler",
      has("c++") || has("g++") || has("clang++"),
      "Install your distribution's build-essential or C++ development tools.",
    );
  }
  add(
    "Workspace access",
    writable(root),
    "Check workspace read/write permissions and free space, or use a writable checkout.",
    true,
  );
  add(
    "Temporary directory",
    writable(temp),
    "Check free space and set TEMP or TMPDIR to a writable directory.",
    true,
  );
  return checks;
}

export function doctor(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help)
    return console.log(
      "shed doctor [--json]   Check the package, PATH, browsers, runtime and directory permissions.",
    );
  const checks = diagnose();
  const ok = !checks.some((c) => c.status === "error");
  if (values.json) console.log(JSON.stringify({ ok, checks }));
  else
    for (const check of checks)
      console.log(
        "[" +
          check.status +
          "] " +
          check.name +
          (check.fix ? " - " + check.fix : ""),
      );
  if (!ok) process.exitCode = 1;
}
