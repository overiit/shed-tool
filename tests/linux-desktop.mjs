import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { join, resolve } from "node:path";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { freePort } from "./harness.mjs";

assert.equal(process.platform, "linux");
const home = mkdtempSync(join(tmpdir(), "shed-linux-"));
const repo = join(home, "Dinner service");
const binary = resolve("src-tauri/target/debug/shed");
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
  if (!res.ok) throw Error(path + " " + value.error + " " + value.message);
  return value;
}
const execute = (fn, ...args) =>
  request(session + "/execute/sync", {
    script: "return (" + fn.toString() + ")(...arguments)",
    args,
  });
async function wait(name, check, timeout = 14000) {
  const deadline = Date.now() + timeout;
  do {
    if (await check()) return;
    await delay(120);
  } while (Date.now() < deadline);
  throw Error("Timed out waiting for " + name);
}
const button = (name) =>
  wait(name, () =>
    execute((label) => {
      const buttons = [...document.querySelectorAll("button")].filter(
        (el) => el.offsetWidth && !el.disabled,
      );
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
    }, name),
  );
const fill = (label, text) =>
  wait(label, () =>
    execute(
      (key, value) => {
        const input = [...document.querySelectorAll("input,textarea")].find(
          (el) =>
            el.getAttribute("aria-label") === key &&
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
    execute((query) => !!document.querySelector(query)?.offsetWidth, selector),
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
try {
  mkdirSync(repo);
  const git = (...args) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-b", "main");
  writeFileSync(join(repo, "readme.txt"), "Test kitchen");
  git("add", ".");
  git(
    "-c",
    "user.name=Kitchen",
    "-c",
    "user.email=kitchen@example.test",
    "commit",
    "-m",
    "Set up dinner",
  );
  driver = spawn("WebKitWebDriver", ["--port=" + port], {
    cwd: home,
    stdio: "inherit",
    env: {
      PATH: process.env.PATH,
      HOME: home,
      DISPLAY: process.env.DISPLAY,
      XAUTHORITY: process.env.XAUTHORITY,
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
      LANG: "C.UTF-8",
      XDG_CONFIG_HOME: join(home, "config"),
      XDG_DATA_HOME: join(home, "data"),
      XDG_CACHE_HOME: join(home, "cache"),
      SHED_SERVERS: join(home, "servers"),
      TAURI_WEBVIEW_AUTOMATION: "true",
      LIBGL_ALWAYS_SOFTWARE: "1",
    },
  });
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
  await fill("Project folder", repo);
  await button("Open project");
  await visible(".treeNav");
  await button("Skip setup");
  await snap("workspace");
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
  await snap("host");
  await button("Open server projects");
  await button("Share with server");
  await button("Share project");
  await wait("project link", () =>
    execute(() =>
      document
        .querySelector('button[title="Sync status"]')
        ?.innerText.includes("Connected"),
    ),
  );
  await snap("connected");
  await button("Tasks");
  await button("New task");
  await fill("Title", "Check the dinner timer");
  await button("Save");
  await visible('.boardItem[aria-label="Check the dinner timer"]');
  await snap("task");
  await button("Settings");
  await button("Host sync");
  await button("Stop");
  await button("Continue");
  await wait("stopped", () =>
    execute(() =>
      document.querySelector(".privateHost")?.innerText.includes("Stopped"),
    ),
  );
  await assert.rejects(fetch("http://127.0.0.1:4320/v1/session"));
  assert.equal(git("status", "--porcelain"), "");
  console.log("Local project, managed server, sharing, task and stop passed");
} catch (e) {
  if (session) {
    console.error(
      await execute(() =>
        document.body.innerText
          .slice(-1200)
          .replace(/[a-zA-Z0-9_-]{24,}/g, "[hidden]"),
      ).catch(() => null),
    );
  }
  throw e;
} finally {
  if (session) await request(session, undefined, "DELETE").catch(() => {});
  driver?.kill();
  rmSync(home, { recursive: true, force: true, maxRetries: 3 });
}
