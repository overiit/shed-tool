import { desktop, freePort } from "./harness.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
await desktop("private-host", async ({ p, label, btn, tmp, snap, restart }) => {
  const port = await freePort(),
    url = "http://127.0.0.1:" + port;
  const settings = async () => {
    await btn("Settings");
    await btn("Host sync");
  };
  await settings();
  await p.getByText("Port and storage").click();
  await label("Private port").fill(String(port));
  await p.getByLabel("Start when Shed opens").check();
  await btn("Start private server");
  await p.getByText("Running at " + url).waitFor();
  await snap("private-host");
  const key = readFileSync(
    join(tmp, "servers", "private", String(port), "owner.key"),
    "utf8",
  );
  const host = (op, args = {}) =>
    p.evaluate(
      ({ op, args }) =>
        window.__TAURI_INTERNALS__.invoke("request", {
          service: "host",
          root: "",
          op,
          args,
        }),
      { op, args },
    );
  const handle = (await host("status")).key;
  await assert.rejects(
    p.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke("request", {
        service: "updates",
        root: "",
        op: "download",
        args: {},
      }),
    ),
    /Stop the private server/,
  );
  assert.match(handle, /^local-host:[a-f0-9]{64}$/);
  await assert.rejects(
    host("authorize", { key: handle, origin: "https://example.invalid" }),
  );
  assert.equal(key.length, 64);
  assert(!(await p.locator("body").innerText()).includes(key));
  assert.equal((await fetch(url + "/v1/session")).status, 401);
  await btn("Open server projects");
  await p.getByText("Share with server", { exact: true }).waitFor();
  await snap("private-directory");
  assert(!(await p.locator("body").innerText()).includes(key));
  await btn("Share with server");
  await btn("Share project");
  const online = () =>
    p
      .locator('button[title="Sync status"]')
      .filter({ hasText: "Connected" })
      .waitFor();
  await online();
  await btn("Settings");
  await btn("Runners");
  await btn("Set up");
  await btn("Another device");
  await btn("Create pairing code");
  await btn("Cancel code");
  await p.keyboard.press("Escape");
  await settings();
  await btn("Stop");
  await btn("Continue");
  await p.getByText("Stopped", { exact: true }).waitFor();
  await btn("Start private server");
  await p.getByText("Running at " + url).waitFor();
  await online();
  p = await restart();
  await online();
  await settings();
  await p.getByText("Running at " + url).waitFor();
  assert(
    readFileSync(
      join(tmp, "servers", "private", String(port), "owner.key"),
      "utf8",
    ) === key,
  );
  await p.getByLabel("Start when Shed opens").uncheck();
  await btn("Stop");
  await btn("Continue");
  await p.getByText("Stopped", { exact: true }).waitFor();
  await assert.rejects(host("authorize", { key: handle, origin: url }));
  await snap("private-stopped");
  await assert.rejects(fetch(url + "/v1/session"));
  p = await restart();
  await settings();
  await p.getByText("Stopped", { exact: true }).waitFor();
  await assert.rejects(fetch(url + "/v1/session"));
  await btn("Start private server");
  await online();
  console.log("Private host startup, directory, restart and stop passed");
});
