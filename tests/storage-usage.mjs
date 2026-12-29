import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";

mkdirSync(".context/screens", { recursive: true });
await browserFixture("storage-usage", async (page, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    const api = async (path, method = "GET", body) => {
      const result = await fetch(new URL("v1/" + path, url), {
        method,
        headers: { authorization: "Bearer " + key },
        body,
      });
      assert.ok(result.ok, "Fixture request failed: " + result.status);
      return result.json();
    };
    const project = (await api("session")).project;
    const upload = async (bytes, kind) => {
      const hash = createHash("sha256").update(bytes).digest("hex");
      await api(
        "projects/" + project.id + "/" + kind + "/" + hash,
        "PUT",
        bytes,
      );
    };
    const mib = 1024 ** 2;
    await upload(Buffer.alloc(mib, 10), "files");
    await upload(Buffer.alloc(2 * mib, 20), "parts");
    for (const kind of ["files", "parts"])
      await upload(Buffer.alloc(mib / 2, 30), kind);
    const member = (
      await api("keys", "POST", JSON.stringify({ label: "Review" }))
    ).key;
    let scans = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/storage/usage")) scans++;
    });
    await page.setViewportSize({ width: 980, height: 800 });
    await page.evaluate((data) => window.connectStorage(data), { url, key });
    await page.getByText("3 indexed files / 3.5 MiB").waitFor();
    assert.equal(scans, 0);
    await page.getByText("Storage breakdown").click();
    await page.getByText("Shared by both").waitFor();
    assert.equal(scans, 1);
    const amount = async (name, size) =>
      assert(
        (
          await page.getByText(name, { exact: true }).locator("..").innerText()
        ).includes(size),
      );
    await amount("Shared by both", "512 KiB");
    await amount("Runner and playtest builds", "2 MiB");
    await amount("Chat, task and project attachments", "1 MiB");
    await upload(Buffer.alloc(mib, 40), "parts");
    const refresh = page.getByRole("button", { name: "Refresh sizes" });
    await refresh.press("Enter");
    await page.getByText("3 MiB", { exact: true }).waitFor();
    await page.getByText("4 indexed files / 4.5 MiB").waitFor();
    assert(await refresh.evaluate((e) => document.activeElement === e));
    assert.equal(scans, 2);
    await page.route("**/v1/storage/usage", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), objects: null },
      });
    });
    await page.route("**/v1/storage", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: {
          ...(await response.json()),
          capacity: {
            database: null,
            files: { total: 20 * 1024 * mib, free: 1024 * mib },
          },
        },
      });
    });
    await refresh.press("Enter");
    await page.getByText("Unknown", { exact: true }).waitFor();
    await page.getByText("Database disk capacity unavailable").waitFor();
    await page.getByText("File storage disk").waitFor();
    assert.equal(await page.getByText(/Low disk space/).count(), 0);
    await page.route("**/v1/storage", (route) => route.abort(), { times: 1 });
    await refresh.press("Enter");
    const stale = page.getByText(/Showing the last storage readings/);
    await stale.waitFor();
    assert(await page.getByText("Shared by both").isVisible());
    await refresh.click();
    await stale.waitFor({ state: "hidden" });
    assert(await page.getByText("Shared by both").isVisible());
    await page.evaluate(() => window.stopSync());

    const preview = await open();
    await preview.setViewportSize({ width: 920, height: 760 });
    await preview.route("**/v1/storage", async (route) => {
      const response = await route.fetch();
      const base = await response.json();
      await route.fulfill({
        response,
        json: {
          ...base,
          active: "remote",
          connected: true,
          capacity: { database: { total: 64 * 1024 * mib, free: 630 * mib } },
        },
      });
    });
    await preview.evaluate((data) => window.connectStorage(data), { url, key });
    await preview
      .getByRole("alert")
      .filter({ hasText: "Low disk space" })
      .waitFor();
    await preview.getByText("Storage breakdown").click();
    await preview.getByText("Shared by both").waitFor();
    for (const secret of [key, member, project.id])
      assert(!(await preview.locator("body").innerText()).includes(secret));
    await preview.screenshot({ path: ".context/screens/server-storage.png" });
    await preview.setViewportSize({ width: 390, height: 756 });
    assert(
      await preview
        .getByRole("dialog")
        .evaluate((node) => node.scrollWidth <= node.clientWidth),
    );
    await preview.screenshot({
      path: ".context/screens/server-storage-small.png",
    });
    await preview.evaluate(() => window.stopSync());

    const viewer = await open();
    let tried = false;
    viewer.on("request", (r) => {
      if (r.url().endsWith("/storage/usage")) tried = true;
    });
    await viewer.evaluate((data) => window.connectStorage(data), {
      url,
      key: member,
    });
    await viewer.getByText("4 indexed files / 4.5 MiB").waitFor();
    assert.equal(await viewer.getByText("Storage breakdown").count(), 0);
    assert.equal(await viewer.getByText("Server disk").count(), 0);
    assert(!tried);
    await viewer.evaluate(() => window.stopSync());
    console.log(
      "Owner-only storage totals, deduplication, refresh and simulated low space warning passed.",
    );
  }),
);
