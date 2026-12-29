import { desktop, freePort } from "./harness.mjs";
import assert from "node:assert/strict";
await desktop("services", async ({ p, label, btn, title }) => {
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
  await btn("Hide");
  assert.ok((await fetch(url)).status);
  await title("Terminal");
  await title("End session");
  await p.waitForTimeout(1000);
  await assert.rejects(fetch(url));
  console.log("Hosted sync starts, stays live while hidden and stops on close");
});
