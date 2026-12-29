import { browserFixture } from "./browser-fixture.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { zipSync } from "fflate";
import { createHash } from "node:crypto";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("runner-results", async (p) => {
  const zip = Buffer.from(
    zipSync({ "notes.txt": new TextEncoder().encode("Lighting check") }),
  );
  const manifest = {
    bytes: zip.length,
    name: "Kitchen-Linux.zip",
    parts: [createHash("sha256").update(zip).digest("hex")],
  };
  const build = {
    id: "completed",
    name: manifest.name,
    bytes: manifest.bytes,
    expires: Date.now() + 3600000,
    revision: "Build laptop / Linux / 6a974ec912e0",
  };
  const other = { ...build, id: "foreign", name: "Shared.zip" };
  const requests = [];
  p.on("request", (r) => requests.push(r.url() + (r.postData() || "")));
  let expired = false;
  await p.route("**/v1/runners**", (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const headers = {
      "X-Shed-Version": "0.2.0",
      "X-Shed-Protocol": "1",
      "X-Shed-Min-Protocol": "1",
    };

    switch (url.pathname.split("/").pop()) {
      case "runners":
        return r.fulfill({
          headers,
          json: [
            {
              name: "Studio PC",
              platform: "win32 / x64",
              approved: true,
              online: true,
              id: "pc",
              actions: ["Export Windows"],
              builds: ["Export Windows"],
              scope: "actions",
            },
          ],
        });
      case "builds":
        return r.fulfill({
          headers,
          json: url.search
            ? expired
              ? [other]
              : [other, build]
            : [other, build],
        });
      case "manifest":
        return r.fulfill({ headers, json: manifest });
      case "download":
        return r.fulfill({ headers, body: zip });
      default:
        return r.abort();
    }
  });
  await p.setViewportSize({ width: 980, height: 960 });
  const copy = await p.evaluate(() => window.setup());
  assert.equal(copy.length, 1);
  assert.equal(copy[0].remoteAction, undefined);
  assert.equal(copy[0].runnerOrigin, undefined);
  assert.equal(copy[0].checkpoint, undefined);
  await p.evaluate(() => window.show());
  const button = (name) => p.getByRole("button", { name, exact: true });
  const shot = async (n) =>
    p
      .getByRole("dialog")
      .screenshot({ path: ".context/screens/runner-result-" + n + ".png" });
  const latest = p.locator(".runnerLast");
  await latest.click();
  const run = p.getByLabel("Workspace run", { exact: true });
  assert.equal(await run.inputValue(), "failure");
  assert.equal(await run.locator("option").count(), 2);
  assert.equal((await p.evaluate(() => window.calls)).length, 0);
  await p.locator(".activity summary").first().click();
  await p
    .getByText("Windows export template missing", { exact: true })
    .first()
    .waitFor();
  await button("Open chat").click();
  assert.equal(await p.evaluate(() => window.selected), "failure");
  await shot("failure");
  await p.evaluate(() => window.finish());
  await run.locator("option[value=newer]").waitFor({ state: "attached" });
  assert.equal(await run.inputValue(), "failure");
  await run.selectOption("completed");
  await button("Save ZIP as...").waitFor();
  assert.equal(await p.getByText("Shared.zip").count(), 0);
  assert(requests.some((r) => r.endsWith("builds?job=completed")));
  const check = async (mode, label) => {
    await p.evaluate((mode) => (window.mode = mode), mode);
    await button("Compare saved files").click();
    await p.getByRole("status").filter({ hasText: label }).waitFor();
  };
  await check("match", "Saved files and commit matched");
  await check("commit", "Different commit, same saved files");
  await check("large", "exceeds 24 MiB");
  await check("error", "Could not check");
  await check("files", "Saved files differ");
  await shot("download");
  await p.evaluate(
    () =>
      (window.showSaveFilePicker = async ({ suggestedName }) => ({
        name: suggestedName,
        async createWritable() {
          return {
            write: (data) => (window.bytes = data.length),
            close: () => (window.saved = true),
          };
        },
      })),
  );
  await button("Save ZIP as...").click();
  await p.getByText(/Saved and verified/).waitFor();
  assert.equal(await p.evaluate(() => window.bytes), manifest.bytes);
  assert.equal(await p.evaluate(() => window.saved), true);
  assert.equal(requests.filter((r) => r.includes("/download")).length, 1);
  await button("All downloads").click();
  await p.getByText("Shared.zip").waitFor();
  expired = true;
  await button("Back to latest run").click();
  await run.selectOption("completed");
  await p.getByText(/expired, was removed/).waitFor();
  assert.equal(await button("Save ZIP as...").count(), 0);
  await p.setViewportSize({ width: 385, height: 680 });
  assert(
    await p
      .locator(".dialogbody")
      .evaluate((el) => el.clientWidth >= el.scrollWidth),
  );
  for (const [key, privateChat] of [
    ["other", false],
    ["owner", true],
  ]) {
    await p.evaluate(([k, priv]) => window.show(k, priv), [key, privateChat]);
    await p.locator(".runnerActions").waitFor();
    assert.equal(await latest.count(), 0);
  }
  assert(
    !requests.some((r) =>
      /submit|do-not-share|hidden-|Windows export|template missing|\.txt|\/link|6a974ec912e0|(?:\/|%2[Ff])studio|2{40}|private-checkpoint/.test(
        r,
      ),
    ),
  );
  console.log(
    "Restored local run history, file comparison, scoped artifact, log and privacy passed",
  );
});
