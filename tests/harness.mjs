import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, delimiter } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { once } from "node:events";

export async function moreTools(page) {
  const tools = page.locator("aside .projectTools");
  if (!(await tools.evaluate((el) => el.open)))
    await tools.locator("summary").click();
}

export async function freePort() {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

function fixture(tmp) {
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  const cli = join(bin, "codex.exe");
  execFileSync(
    "rustc",
    ["--edition", "2021", resolve("tests/provider.rs"), "-o", cli],
    { cwd: tmp },
  );
  copyFileSync(cli, join(bin, "claude.exe"));
  const git = execFileSync("where.exe", ["git.exe"], {
    encoding: "utf8",
  }).split(/\r?\n/)[0];
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(path|codex.*|claude.*|anthropic.*|openai.*|git_.*)$/i.test(key))
      delete env[key];
  }
  return {
    ...env,
    PATH: [bin, dirname(git), join(process.env.SystemRoot, "System32")].join(
      delimiter,
    ),
    HOME: tmp,
    TMP: tmp,
    TEMP: tmp,
    CODEX_HOME: join(tmp, "codex"),
    CLAUDE_CONFIG_DIR: join(tmp, "claude"),
    SHED_ACCOUNTS: join(tmp, "accounts"),
    SHED_FIXTURE: tmp,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "NUL",
    GIT_TERMINAL_PROMPT: "0",
  };
}

export async function desktop(name, run, liveReview = false, checkout) {
  if (process.platform !== "win32") throw Error("Windows WebView2 required");
  const tmp = mkdtempSync(join(tmpdir(), "shed-desktop-")),
    repo = join(tmp, "Demo kitchen");
  const shots = resolve(".context", "screens");
  let browser, p, child;
  const snap = async (label) => {
    await delay(400);
    await p.screenshot({ path: join(shots, label + ".png") });
  };
  try {
    mkdirSync(shots, { recursive: true });
    mkdirSync(repo);
    const env = liveReview
      ? {
          ...process.env,
          GIT_CONFIG_GLOBAL: "NUL",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
        }
      : fixture(tmp);
    if (checkout) {
      delete env.GIT_CONFIG_GLOBAL;
      delete env.GIT_CONFIG_NOSYSTEM;
    }
    if (name === "playtest") {
      const app = execFileSync("where.exe", ["godot.exe"], {
        encoding: "utf8",
      }).split(/\r?\n/)[0];
      env.PATH += delimiter + dirname(app);
      env.APPDATA = tmp;
    }
    const git = (...args) =>
      execFileSync("git", args, { cwd: repo, env, encoding: "utf8" });
    git("init", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    writeFileSync(join(repo, "card-asd.gd"), "var speed = 5\n");
    writeFileSync(join(repo, "card.gd.uid"), "uid://test");
    writeFileSync(join(repo, "project.godot"), "[application]\n");
    writeFileSync(join(repo, "LICENSE"), "Test fixture");
    copyFileSync("src-tauri/icons/icon.png", join(repo, "dish.png"));
    writeFileSync(join(repo, "demo.tscn"), 'texture="res://dish.png"\n');
    git("add", ".");
    git("commit", "-m", "Add scene");
    writeFileSync(join(repo, "card-asd.gd"), "var speed = 10\n");
    const exe = join(tmp, "shed.exe");
    copyFileSync(
      resolve(process.env.SHED_EXE || "src-tauri/target/debug/shed.exe"),
      exe,
    );
    if (name === "services" || name === "projects" || name === "private-host") {
      env.SHED_SERVERS = join(tmp, "servers");
      env.HOME = tmp;
      for (const file of name !== "projects"
        ? ["shed-sync.exe"]
        : ["shed-sync.exe", "shed-runner.exe", "shed-agent.exe"])
        copyFileSync(resolve("out/package", file), join(tmp, file));
    }
    if (name === "runner-host") {
      env.SHED_RUNNER_STORE = join(tmp, "runner-store");
      for (const file of ["shed-runner.exe", "shed-agent.exe"])
        copyFileSync(resolve("out/package", file), join(tmp, file));
    }
    async function launch() {
      const port = await freePort();
      child = spawn(exe, [], {
        cwd: tmp,
        windowsHide: true,
        env: {
          ...env,
          WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
            "--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --remote-debugging-port=" +
            port,
          WEBVIEW2_USER_DATA_FOLDER: join(tmp, "webview"),
        },
      });
      child.stderr.on("data", (b) => console.log(b.toString().slice(-300)));
      for (let n = 0; n < 80 && !browser; n++) {
        if (child.exitCode !== null)
          throw Error("Desktop exited with " + child.exitCode);
        try {
          browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {
            timeout: 1000,
          });
        } catch (e) {
          if (n === 79) throw e;
          await delay(250);
        }
      }
      if (!browser) throw Error("No WebView2 connection");
      for (let n = 0; n < 50 && !p; n++) {
        p = browser.contexts()[0]?.pages()[0];
        await delay(100);
      }
      if (!p) throw Error("No desktop window");
      if (!process.env.SHED_SHOW_TESTS)
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `Add-Type -Name Window -Namespace Test -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);'
          [Test.Window]::SetWindowPos((Get-Process -Id ${child.pid}).MainWindowHandle,[IntPtr]::Zero,-16000,-16000,0,0,21)`,
          ],
          { windowsHide: true },
        );
      p.on("console", (m) => {
        if (m.type() === "error") console.error(m.text().slice(0, 300));
      });
      p.on("pageerror", (err) => console.error(err.message));
      p.setDefaultTimeout(10000);
    }
    async function restart() {
      await browser.close();
      const closed = once(child, "exit");
      child.kill();
      await closed;
      browser = undefined;
      p = undefined;
      await launch();
      await p.locator(".shell.desktop").waitFor();
      return p;
    }
    await launch();
    await p.getByRole("button", { name: "Use personally" }).waitFor();
    const btn = (name) =>
      p.getByRole("button", { name, exact: true }).first().click();
    const title = (name) => p.getByTitle(name, { exact: true }).first().click();
    const label = (name) => p.getByLabel(name, { exact: true }).first();
    console.log("Window", p.url());
    if (name === "desktop") await snap("welcome");
    if (name === "review") {
      await btn("Use commercially");
      await label("Commercial license").fill("test-key");
      await btn("Continue");
    } else await btn("Use personally");
    if (checkout === null)
      return await run({ p, btn, title, label, snap, git, repo, tmp, restart });
    await label("Project folder").fill(checkout ?? repo);
    await btn("Open project");
    await p.locator(".treeNav").waitFor();
    await label("Message").waitFor();
    await run({ p, btn, title, label, snap, git, repo, tmp, restart });
  } catch (e) {
    if (p && !p.isClosed()) {
      await snap(name + "-failure");
      console.log((await p.locator("body").innerText()).slice(-1400));
    }
    throw e;
  } finally {
    await browser?.close();
    if (child && child.exitCode === null) {
      const closed = once(child, "exit");
      try {
        execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
      } catch {
        child.kill();
      }
      await closed;
    }
    if (dirname(tmp) === resolve(tmpdir()))
      rmSync(tmp, { recursive: true, force: true, maxRetries: 18 });
  }
}
export async function addFromBranch(page, branch) {
  await page.getByTitle("Add workspace from branch", { exact: true }).click();
  const query = page.getByLabel("Find a branch", { exact: true });
  await query.fill(branch);
  await page.locator(".branchChoices").getByText(branch, { exact: true }).click();
  await page.locator(".branchrow.here").filter({ hasText: branch }).waitFor();
}
