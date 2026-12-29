import { desktop, freePort } from "./harness.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
await desktop("services", async ({ p, label, btn, title, tmp }) => {
  const port = await freePort();
  await btn("Settings");
  await btn("Host sync");
  await p.getByText("Manual terminal server").click();
  await label("Port").fill(String(port));
  await btn("Start sync server");
  await p
    .locator(".xterm-rows")
    .getByText(/owner key/)
    .first()
    .waitFor({ timeout: 15000 });
  const url = "http://127.0.0.1:" + port;
  const key = readFileSync(
    join(tmp, "servers", String(port), "owner.key"),
    "utf8",
  );
  assert(/^[a-f0-9]{64}$/.test(key));
  assert(!(await p.locator(".xterm-rows").textContent()).includes(key));
  await btn("Hide");
  assert.equal((await fetch(url)).status, 200);
  await title("Server projects");
  await label("Server address").fill(url);
  await btn("API key");
  await label("API key").fill(key);
  await label("Nickname").fill("Ali");
  await btn("Connect server");
  await btn("Share with server");
  await label("Project name").fill("Kitchen Studio");
  await btn("Share project");
  await p
    .locator('button[title="Sync status"]')
    .filter({ hasText: "Connected" })
    .waitFor();
  const projects = await (
    await fetch(url + "/v1/projects", {
      headers: { Authorization: "Bearer " + key },
    })
  ).json();
  assert(projects.some((project) => project.name === "Kitchen Studio"));
  assert(!(await p.locator("body").innerText()).includes(key));
  await title("Switch project");
  await p
    .locator(".profileRows")
    .getByRole("button", { name: "Demo kitchen This computer" })
    .click();
  await p
    .locator(".currentProject small")
    .filter({ hasText: "This computer" })
    .waitFor();
  await title("Terminal");
  await btn("Close Sync " + port);
  const until = Date.now() + 10000;
  while (true) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(1000) });
    } catch (e) {
      if (e.cause?.code === "ECONNREFUSED") break;
    }
    assert(Date.now() < until, "Manual server did not stop");
    await p.waitForTimeout(150);
  }
  console.log(
    "Manual server connected and shared the project, stayed live while hidden and stopped on close",
  );
});
