import { desktop, freePort } from "./harness.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import assert from "node:assert/strict";
await desktop("sync-status", async ({ p, btn, title, label, snap, tmp }) => {
  const key = randomUUID();
  const port = await freePort();
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("SHED_")),
  );
  let server;
  const start = async () => {
    server = spawn(resolve("out/shed-sync.exe"), [], {
      cwd: tmp,
      windowsHide: true,
      env: {
        ...env,
        SHED_OWNER_KEY: key,
        SHED_PORT: String(port),
        SHED_DATA: tmp,
      },
    });
    const [line] = await Promise.race([
      once(server.stdout, "data", { signal: AbortSignal.timeout(15000) }),
      once(server, "exit").then(() => {
        throw Error("Server stopped before startup");
      }),
      once(server, "error").then(([error]) => {
        throw error;
      }),
    ]);
    return line.toString().trim().split(" at ")[1];
  };
  const stop = async () => {
    if (!server || server.exitCode !== null || server.signalCode) return;
    const done = once(server, "exit");
    server.kill();
    await done;
  };
  try {
    const url = await start();
    const state = p.locator(".syncButton");
    const pop = p.locator(".syncSummary");
    await title("Sync status");
    await pop.getByText(/No server linked/).waitFor();
    await btn("Manage team sync");
    await label("Server address").fill(url);
    await btn("API key");
    await label("API key").fill(key);
    await label("Nickname").fill("Lark");
    await p.getByLabel(/I trust this server/).check();
    await btn("Choose project");
    await label("Project name").fill("Kitchen");
    await btn("Create and connect");
    await p
      .locator("dialog")
      .getByText("Connected", { exact: true })
      .first()
      .waitFor();
    await p.keyboard.press("Escape");
    await p.locator(".navscroll").getByText("Tasks").first().click();
    await stop();
    const add = async (name) => {
      await btn("New task");
      await label("Title").fill(name);
      await btn("Save");
      await p.locator(".boardItem").filter({ hasText: name }).waitFor();
    };
    await add("Polish plating sounds");
    await state.filter({ hasText: "Offline" }).waitFor();
    await title("Sync status");
    await pop.getByText(/queued for upload/).waitFor();
    await snap("sync-offline");
    await start();
    await pop.getByText(/Connected\./).waitFor({ timeout: 40000 });
    await pop.getByText("No queued uploads").waitFor();
    await snap("sync-connected");
    await p.keyboard.press("Escape");
    let rejected = false,
      update,
      endpoint,
      headers;
    await p.route("**/events", async (route) => {
      const request = route.request();
      if (
        request.method() === "POST" &&
        !rejected &&
        request.postData()?.includes("Check music cues")
      ) {
        rejected = true;
        endpoint = request.url();
        update = request.postDataJSON();
        const fields = await request.allHeaders();
        headers = {
          authorization: "Bearer " + key,
          "x-shed-protocol": fields["x-shed-protocol"],
          "x-shed-version": fields["x-shed-version"],
        };
        await route.fulfill({
          status: 422,
          headers: { "access-control-allow-origin": "http://tauri.localhost" },
          json: { error: "Project write temporarily unavailable" },
        });
      } else await route.continue();
    });
    await add("Check music cues");
    await state.filter({ hasText: "Rejected updates" }).waitFor();
    await title("Sync status");
    await pop.getByText(/Project write temporarily/).waitFor();
    await snap("sync-rejected");
    await pop.getByText("Retry", { exact: true }).click();
    await state.filter({ hasText: "Connected" }).waitFor();
    await pop.getByText("No queued uploads").waitFor();
    assert.equal(new URL(endpoint).origin, new URL(url).origin);
    const feed = await (
      await p.request.get(endpoint + "?after=0&wait=0", { headers })
    ).json();
    const tasks = feed.events.filter(
      (e) => e.kind === "entry" && e.payload.type === "task",
    );
    assert.deepEqual(
      tasks.map((t) => t.payload.title),
      ["Polish plating sounds", "Check music cues"],
    );
    const conflictResponse = await p.request.post(endpoint, {
      headers,
      data: {
        ...update,
        id: randomUUID(),
        deviceId: randomUUID(),
        payload: {
          ...update.payload,
          revision: randomUUID(),
          baseRevision: randomUUID(),
          body: "Alternate mix",
        },
      },
    });
    assert(conflictResponse.ok());
    await pop.getByText("Review copies").waitFor();
    await snap("sync-copy");
    await pop
      .getByRole("button", { name: "Check music cues (conflict copy)" })
      .click();
    await label("Title").waitFor();
    assert.equal(
      await label("Title").inputValue(),
      "Check music cues (conflict copy)",
    );
    await p
      .locator("dialog[open]")
      .getByText("Alternate mix")
      .first()
      .waitFor();
    await p.keyboard.press("Escape");
    await title("Server projects");
    await p.locator(".serverProject").filter({ hasText: "Linked" }).waitFor();
    console.log(
      "Offline task, server restart, rejection retry and linked directory passed",
    );
  } finally {
    await stop();
  }
});
