import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  mkdtempSync,
  existsSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { freePort } from "./harness.mjs";

assert.equal(process.platform, "linux");
export const gitEnv = (home) => ({
  HOME: home,
  PATH: process.env.PATH,
  LANG: "C.UTF-8",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
  GIT_TERMINAL_PROMPT: "0",
  GIT_ALLOW_PROTOCOL: "file",
});

export function gitFor(home, repo) {
  return (...args) => {
    try {
      return execFileSync("git", args, {
        cwd: repo,
        env: gitEnv(home),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      const op = args[0].startsWith("-") ? "setup" : args[0];
      throw new FixtureError(
        "Fixture Git " + op + " failed: " + (e.status ?? e.code),
      );
    }
  };
}

const binary = resolve("src-tauri/target/debug/shed");
export async function wait(name, check, timeout = 14000) {
  const deadline = Date.now() + timeout;
  do {
    if (await check()) return;
    await delay(120);
  } while (Date.now() < deadline);
  throw new FixtureError("Timed out waiting for " + name);
}

const clients = [];
class FixtureError extends Error {}

export async function linuxTest(run) {
  let home;
  try {
    home = mkdtempSync(join(tmpdir(), "shed-linux-"));
    await run(home);
  } catch (e) {
    for (const client of clients) await client.report();
    const line = /\b(linux-[a-z-]+\.mjs:\d+:\d+)/.exec(e.stack || "")?.[1];
    const reason =
      e instanceof FixtureError
        ? e.message
        : e.code === "ERR_ASSERTION"
          ? "assertion failed"
          : "fixture failed";
    console.error(line || "Linux desktop", reason);
    process.exitCode = 1;
  } finally {
    for (const client of clients.splice(0).reverse()) await client.close();
    if (home) {
      try {
        await wait(
          "temporary profile cleanup",
          async () => {
            try {
              await rm(home, { recursive: true, force: true });
            } catch (e) {
              if (!["EBUSY", "ENOTEMPTY", "ENOENT"].includes(e.code)) throw e;
              return false;
            }
            await delay(250);
            return !existsSync(home);
          },
          5000,
        );
      } catch (e) {
        console.error(
          "Could not remove temporary fixture",
          e.code || "timeout",
        );
        process.exitCode = 1;
      }
    }
  }
}

export async function desktop(home, repo) {
  const port = await freePort();
  const endpoint = "http://127.0.0.1:" + port;
  let session = "";
  let driver;

  async function request(path, data, method = data ? "POST" : "GET") {
    const res = await fetch(endpoint + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(30000),
    });
    const { value } = await res.json();
    if (!res.ok) {
      const code = /^[a-z ]{1,40}$/.test(value?.error) ? value.error : "failed";
      throw new FixtureError("WebDriver " + res.status + ": " + code);
    }
    return value;
  }
  const execute = (fn, ...args) =>
    request(session + "/execute/sync", {
      script: "return (" + fn.toString() + ")(...arguments)",
      args,
    });
  const button = (name, scope = "body") =>
    wait(name, () =>
      execute(
        (label, query) => {
          const target = document.querySelectorAll(query);
          const buttons = [
            ...(target[target.length - 1]?.querySelectorAll("button") || []),
          ].filter((el) => el.offsetWidth && !el.disabled);
          const b = buttons.find(
            (el) =>
              el.getAttribute("aria-label") === label ||
              el.innerText.trim() === label ||
              [...el.childNodes].some(
                (n) => n.nodeType === Node.TEXT_NODE && n.data.trim() === label,
              ) ||
              el.title === label,
          );
          if (!b) return false;
          b.click();
          return true;
        },
        name,
        scope,
      ),
    );
  async function clickButton(selector, label) {
    await wait(label, () =>
      execute(
        (query, name) => {
          const b = document.querySelector(query);
          return !!b?.offsetWidth && !b.disabled && b.innerText.trim() === name;
        },
        selector,
        label,
      ),
    );
    const element = await request(session + "/element", {
      using: "css selector",
      value: selector,
    });
    const id = element["element-6066-11e4-a52e-4f735466cecf"];
    assert(id);
    const path = session + "/element/" + encodeURIComponent(id);
    assert((await request(path + "/text")).trim() === label);
    await request(path + "/click", {});
  }
  async function approve(scope, label) {
    await clickButton(scope + " footer button.primary", label);
    console.log("Approved:", label);
  }
  const fill = (label, text) =>
    wait(label, () =>
      execute(
        (key, value) => {
          const input = [...document.querySelectorAll("input,textarea")].find(
            (el) =>
              (el.getAttribute("aria-label") === key ||
                [...(el.labels || [])].some(
                  (label) => label.innerText.trim() === key,
                )) &&
              el.offsetWidth &&
              !el.disabled,
          );
          if (!input) return false;
          input.focus();
          Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(input),
            "value",
          ).set.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          return true;
        },
        label,
        text,
      ),
    );
  const visible = (selector) =>
    wait(selector, () =>
      execute(
        (query) => !!document.querySelector(query)?.offsetWidth,
        selector,
      ),
    );
  const snap = async (name) => {
    await delay(300);
    const data = await request(session + "/screenshot");
    mkdirSync(".context/screens", { recursive: true });
    writeFileSync(
      ".context/screens/linux-" + name + ".png",
      Buffer.from(data, "base64"),
    );
    console.log("Desktop:", name);
  };
  const close = async () => {
    if (session) await request(session, undefined, "DELETE").catch(() => {});
    if (driver?.pid && driver.exitCode == null && !driver.signalCode) {
      const closed = new Promise((resolve) => driver.once("exit", resolve));
      driver.kill();
      await Promise.race([closed, delay(2500, undefined, { ref: false })]);
      if (driver.exitCode == null && !driver.signalCode) {
        driver.kill("SIGKILL");
        await closed;
      }
    }
  };
  const report = async () => {
    if (!session) return;
    const info = await execute(() => {
      const visible = (s) => !!document.querySelector(s)?.offsetWidth;
      const screens = [
        ".treeNav",
        ".privateHost",
        ".serverProject",
        ".teamView",
        ".sendRevision",
        ".sendDestination",
        ".grantReceipt",
      ];
      const actions = [
        "Review commit",
        "Commit locally",
        "Save and check Git",
        "Send update",
        "Check Git",
        "Push to Git",
        "Pull changes",
        "Pull now",
        "Push now",
        "Share revision",
        "Continue",
        "Link and open",
        "Share project",
        "Add folder",
      ];
      const buttons = [...document.querySelectorAll("button")];
      return {
        views: screens.filter(visible),
        enabled: actions.filter((a) =>
          buttons.some(
            (b) => b.offsetWidth && !b.disabled && b.innerText.trim() === a,
          ),
        ),
        dialogs: document.querySelectorAll("dialog[open]").length,
        alert: visible('[role="alert"]'),
      };
    }).catch(() => null);
    console.error("Desktop state:", info);
  };
  clients.push({ close, report });
  driver = spawn("WebKitWebDriver", ["--port=" + port], {
    cwd: home,
    stdio: "ignore",
    env: {
      ...gitEnv(home),
      DISPLAY: process.env.DISPLAY,
      XAUTHORITY: process.env.XAUTHORITY,
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
      XDG_CONFIG_HOME: join(home, "config"),
      XDG_DATA_HOME: join(home, "data"),
      XDG_CACHE_HOME: join(home, "cache"),
      SHED_SERVERS: join(home, "servers"),
      TAURI_WEBVIEW_AUTOMATION: "true",
      LIBGL_ALWAYS_SOFTWARE: "1",
    },
  });
  driver.on("error", () => {});
  await wait("WebKit driver", () =>
    request("/status")
      .then((r) => r.ready)
      .catch(() => false),
  );
  const opened = await request("/session", {
    capabilities: {
      alwaysMatch: { "webkitgtk:browserOptions": { binary, args: [] } },
    },
  });
  session = "/session/" + opened.sessionId;
  await button("Use personally");
  const client = { snap, button, clickButton, approve, fill, execute, visible };
  if (!repo) return client;
  await fill("Project folder", repo);
  await button("Open project");
  await visible(".treeNav");
  await button("Skip setup");
  return client;
}

export async function hostProject(owner, home, screen = "host") {
  const { button, execute, snap } = owner;
  await button("Settings");
  await button("Host sync");
  await button("Start private server");
  await wait("server", () =>
    execute(() =>
      document.body.innerText.includes("Running at http://127.0.0.1:4320"),
    ),
  );
  const key = readFileSync(
    join(home, "servers", "private", "4320", "owner.key"),
    "utf8",
  );
  assert.equal(key.length, 64);
  assert.equal((await fetch("http://127.0.0.1:4320/v1/session")).status, 401);
  assert(!(await execute(() => document.body.innerText)).includes(key));
  await snap(screen);
  await button("Open server projects");
  await button("Share with server");
  await button("Share project");
  await connected(owner);
  return key;
}

export async function connectPeer(peer, key, entry = "Server projects") {
  const account = await fetch("http://127.0.0.1:4320/v1/keys", {
    method: "POST",
    headers: { authorization: "Bearer " + key },
    body: JSON.stringify({ label: "Reviewer" }),
  }).then((r) => r.json());
  assert(account.key);
  await peer.button(entry);
  await peer.fill("Server address", "http://127.0.0.1:4320");
  await peer.button("API key");
  await peer.fill("API key", account.key);
  await peer.fill("Nickname", "Robin");
  await peer.button("Connect server");
}

export async function connected(peer) {
  await wait("team connected", () =>
    peer.execute(() =>
      document
        .querySelector('button[title="Sync status"]')
        ?.innerText.includes("Connected"),
    ),
  );
}

export async function stopHost({ button, execute, approve }) {
  await button("Settings");
  await button("Host sync");
  await button("Stop");
  await approve('dialog[open][aria-label="Confirm action"]', "Continue");
  await wait("stopped", () =>
    execute(() =>
      document.querySelector(".privateHost")?.innerText.includes("Stopped"),
    ),
  );
  await assert.rejects(fetch("http://127.0.0.1:4320/v1/session"));
}
