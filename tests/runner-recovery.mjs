import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { zipSync } from "fflate";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("runner-recovery", async (p, open, origin) =>
  withServer(origin, async ({ url, key }, { start, stop }) => {
    const endpoint = (path) => new URL("v1/" + path, url);
    const { release, protocol } = await fetch(endpoint("version")).then((r) =>
      r.json(),
    );
    const headers = (auth) => ({
      Authorization: "Bearer " + auth,
      "X-Shed-Version": release,
      "X-Shed-Protocol": String(protocol),
    });
    const {
      keyId,
      project: { id: projectId },
    } = await fetch(endpoint("session"), {
      headers: headers(key),
    }).then((r) => r.json());
    assert(keyId && projectId);
    const call = async (path, data, auth = key) => {
      const response = await fetch(endpoint("runners/" + path), {
        headers: { ...headers(auth), "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify(data),
      });
      assert(response.ok, path + " failed with " + response.status);
      return response.json();
    };
    const action = "Export for Linux";
    const { code } = await call("pair", { scope: "both" });
    const device = await call(
      "redeem",
      {
        code,
        limit: "both",
        platform: "linux / x64",
        name: "Studio",
        actions: [action],
        builds: [action],
      },
      "",
    );
    const runner = (path, data) => call(path, data, device.key);
    await call("approve", { id: device.id });
    const begin = async (agent = false) => {
      const id = randomUUID();
      await runner("next", {});
      await call("submit", {
        id,
        ...(agent
          ? {
              kind: "agent",
              request: { provider: "codex", prompt: "Review test fixtures" },
            }
          : { kind: "action", action, expectsZip: true }),
        device: device.id,
        head: "6a974ec912e0" + "a".repeat(28),
        tree: "2".repeat(40),
        patch: "",
      });
      assert.equal((await runner("next", {})).task.id, id);
      assert((await runner("ack", { id, claim: randomUUID() })).accepted);
      await runner("progress", {
        id,
        batch: randomUUID(),
        events: [{ type: "runner", text: "Checking workspace" }],
        stage: "running",
      });
      await p.evaluate((args) => window.display(args), {
        url,
        key,
        projectId,
        keyId,
        id,
        agent,
      });
      return id;
    };
    const button = (name) => p.getByRole("button", { name, exact: true });
    const status = (text) =>
      p
        .getByRole("status")
        .filter({ hasText: text })
        .waitFor({ timeout: 18000 });
    const shot = (name) =>
      p
        .locator(".runnerProgress")
        .screenshot({ path: ".context/screens/runner-" + name + ".png" });
    const requests = [];
    p.on("request", (r) => {
      if (r.method() === "POST") requests.push(new URL(r.url()).pathname);
    });
    const id = await begin();
    await status("Outcome unknown");
    await button("Watch progress").click();
    await status("Running command");
    await stop();
    await p
      .getByText(
        /Server unavailable. Retrying status only. Last reported step was "Running command"/,
      )
      .waitFor();
    await shot("offline");
    await start();
    await status("Running command");
    await status("Waiting for runner");
    await shot("waiting");
    const batch = {
      id,
      batch: randomUUID(),
      stage: "uploading",
      percent: 48,
      events: [{ type: "runner", text: "Packaging" }],
    };
    await runner("progress", batch);
    await runner("progress", batch);
    await status("Uploading build (48%)");
    await shot("resumed");
    assert.equal((await call("status", { id })).events.length, 2);
    const bytes = zipSync({
      "readme.txt": new TextEncoder().encode("Kitchen"),
    });
    const hash = createHash("sha256").update(bytes).digest("hex");
    const upload = await fetch(endpoint("runners/parts/" + id + "/" + hash), {
      method: "PUT",
      headers: headers(device.key),
      body: bytes,
    });
    assert(upload.ok, "part failed with " + upload.status);
    await runner("finish", {
      id,
      result: {
        build: { name: "Kitchen.zip", parts: [hash] },
        patch: btoa("proposed changes"),
      },
    });
    assert.deepEqual(await call("status", { id, summary: true }), {
      state: "done",
    });
    await status("Result available");
    assert.equal(await button("Cancel runner job").count(), 0);
    assert.deepEqual(await p.evaluate(() => window.outcome()), {
      state: "interrupted",
      attachments: [],
      text: "",
    });
    await button("Retrieve runner result").click();
    await status("Build ready");
    assert.equal(
      await p
        .locator(".runnerProgress")
        .getByText(/^[0-9]+m [0-9]+s$/)
        .count(),
      0,
    );
    assert.deepEqual(await p.evaluate(() => window.outcome()), {
      state: "done",
      attachments: ["runner-" + id.slice(0, 8) + ".patch"],
      text: "",
    });
    const second = await begin();
    await button("Watch progress").click();
    await status("Running command");
    await button("Stop watching").click();
    await stop();
    const cancel = async () => {
      await button("Cancel runner job").click();
      await button("Continue").click();
    };
    await cancel();
    await status("Cancellation unconfirmed");
    await shot("unconfirmed");
    await start();
    let attempts = 0;
    await p.route("**/runners/cancel", async (r) => {
      if (++attempts > 1) return r.continue();
      const reply = await r.fetch();
      assert(reply.ok());
      await r.abort();
    });
    await cancel();
    await status(/^Cancelled$/);
    assert.equal(attempts, 2);
    assert((await runner("progress", { ...batch, id: second })).cancel);
    assert.equal((await call("status", { id: second })).state, "cancelled");
    const agent = await begin(true);
    await button("Watch progress").click();
    await status("Running command");
    await button("Stop watching").click();
    await runner("finish", {
      id: agent,
      result: { text: "Checked the fixture." },
    });
    await cancel();
    await status("Result available");
    assert.equal(await button("Cancel runner job").count(), 0);
    await button("Retrieve runner result").click();
    await p.getByText("Checked the fixture.").first().waitFor();
    assert.equal((await p.evaluate(() => window.outcome())).state, "done");
    await begin(true);
    await cancel();
    await p.getByText("Cancellation recorded by the server.").first().waitFor();
    assert.deepEqual(await p.evaluate(() => window.outcome()), {
      state: "interrupted",
      attachments: [],
      text: "Cancellation recorded by the server.",
    });
    await begin();
    await button("Watch progress").click();
    await status("Running command");
    await p.evaluate(() => window.switchMember());
    await p.getByText(/Reconnect to the original project/).waitFor();
    assert.equal(await button("Cancel runner job").count(), 0);
    const count = requests.length;
    await p.waitForTimeout(2400);
    assert.equal(requests.length, count);
    assert(
      requests.every((path) =>
        ["/v1/runners/status", "/v1/runners/cancel"].includes(path),
      ),
    );
    console.log(
      "Runner progress recovered after sync restart, interrupted cancellation, lost reply and account change.",
    );
  }),
);
