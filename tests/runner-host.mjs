import { desktop } from "./harness.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
await desktop("runner-host", async ({ p, label, btn, title, tmp, snap }) => {
  const refusal = await p.evaluate(async () => {
    try {
      await window.__TAURI_INTERNALS__.invoke(
        "write_build",
        new Uint8Array(8 * 1024 * 1024),
        { headers: { "x-shed-transfer": "fixture" } },
      );
    } catch (error) {
      return String(error);
    }
  });
  assert.match(refusal, /Download no longer active/);
  const key = randomUUID();
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("SHED_")),
  );
  const server = spawn(resolve("out/shed-sync.exe"), [], {
    cwd: tmp,
    windowsHide: true,
    env: {
      ...env,
      SHED_OWNER_KEY: key,
      SHED_PORT: "0",
      SHED_DATA: join(tmp, "server"),
    },
  });
  try {
    const [line] = await once(server.stdout, "data");
    const url = line.toString().trim().split(" at ")[1];
    await title("Server projects");
    await label("Server address").fill(url);
    await btn("API key");
    await label("API key").fill(key);
    await label("Nickname").fill("Kitchen");
    await btn("Connect server");
    await btn("Share with server");
    await btn("Share project");
    await p.locator("dialog[open]").waitFor({ state: "hidden" });
    await btn("Settings");
    await btn("Runners");
    await btn("Set up");
    await p.getByLabel("New device can run").selectOption("actions");
    await label("Device name").fill("Kitchen PC");
    await btn("Add command");
    await label("Action name").fill("Check this build");
    await label("Command").fill("git status --short");
    await btn("Pair this computer");
    await btn("Continue");
    await btn("Continue");
    await p
      .locator(".xterm-rows")
      .getByText(/Approve /)
      .first()
      .waitFor({ timeout: 20000 });
    const dir = join(tmp, "runner-store");
    const [file] = readdirSync(dir);
    const credentials = JSON.parse(readFileSync(join(dir, file), "utf8"));
    assert.equal(credentials.limit, "actions");
    const terminal = await p.locator(".xterm-rows").innerText();
    assert(
      !terminal.includes(key) &&
        !terminal.includes(credentials.key) &&
        !terminal.includes("pair_"),
    );
    await btn("Hide");
    await btn("Settings");
    await btn("Runners");
    await p.getByText("Approve device").click();
    await p.locator("dialog").getByText(new RegExp(credentials.id)).waitFor();
    assert(
      await p
        .getByRole("button", { name: "Approve", exact: true })
        .isDisabled(),
    );
    await p.getByLabel("The ID matches the runner terminal").check();
    await snap("runner-pending");
    await btn("Approve");
    await p.getByText("Ready", { exact: true }).waitFor();
    await p.getByText("Check this build", { exact: true }).waitFor();
    assert.equal(
      await p.getByRole("button", { name: "Use runner" }).count(),
      0,
    );
    await snap("runner-approved");
    if (!(await p.getByRole("button", { name: "Revoke" }).isVisible()))
      await p.getByText("Manage access").click();
    await btn("Revoke");
    await btn("Continue");
    await p.getByText("No paired runners").waitFor();
    await p.keyboard.press("Escape");
    await title("Terminal");
    await p
      .locator(".xterm-rows")
      .getByText(/Runner key revoked/)
      .first()
      .waitFor({ timeout: 20000 });
    console.log(
      "Private local pairing, limited approval and revocation passed",
    );
  } finally {
    if (server.exitCode === null) {
      const done = once(server, "exit");
      server.kill();
      await done;
    }
  }
});
