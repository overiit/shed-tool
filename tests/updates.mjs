import { browserFixture } from "./browser-fixture.mjs";
import assert from "node:assert/strict";
await browserFixture("updates", async (page, open) => {
  await page.getByText("Check for updates", { exact: true }).click();
  const install = page.getByText(/Install and restart/);
  await page.evaluate(() => (window.pause = true));
  await install.click();
  await page.locator("dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByText("Cancel download").click();
  await page.getByText(/Cancelled/).waitFor();
  await page.evaluate(() => {
    window.pause = false;
    window.block = true;
  });
  await install.click();
  await page.getByText(/Job started/).waitFor();
  assert.equal(
    await page.evaluate(() => window.calls.includes("install")),
    false,
  );
  await page.evaluate(() => {
    window.block = false;
    window.calls = [];
  });
  await install.click();
  await page.getByText(/Installer test/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls), [
    "flush",
    "download",
    "flush",
    "install",
  ]);
  const p = await open(() => {
    window.active = true;
  });
  const button = (name) => p.getByRole("button", { name, exact: true });
  await button("Check for updates").click();
  const update = p.getByText(/Install and restart/);
  const list = p.locator(".updateWork");
  await list.getByText("Refine the menu").waitFor();
  await list.getByText("menu / colors / Codex").waitFor();
  await list.getByText("kitchen / test / Terminal").waitFor();
  await list.getByText("menu / title / Terminal").waitFor();
  await p.waitForFunction(() => window.tabs()[0]?.[1]);
  assert.equal(await list.getByText("Finished build").count(), 0);
  assert(await update.isDisabled());
  await p
    .locator(".surfaceDialog")
    .screenshot({ path: ".context/screens/update-blockers.png" });
  const resolve = async (name, accept = true, replace = false) => {
    await button(name).click();
    const modal = p.locator("dialog[open]");
    await modal.waitFor();
    if (replace) await p.evaluate(() => window.replaceJob());
    await modal
      .getByRole("button", { name: accept ? name : "Cancel", exact: true })
      .click();
    await modal.waitFor({ state: "hidden" });
  };
  await resolve("Stop job", false);
  await resolve("Stop job", true, true);
  assert.deepEqual(await p.evaluate(() => window.touched), []);
  await resolve("Stop job");
  await p.evaluate(() => {
    window.stopError = true;
  });
  await resolve("Close shell");
  const failed = p.getByText(/Cannot stop terminal/);
  await failed.waitFor();
  await p.evaluate(() => {
    window.stopError = false;
    window.orphan();
  });
  await button("Stop session").waitFor();
  assert(await failed.isVisible());
  await resolve("Close shell");
  await resolve("Stop session");
  await p.evaluate(() => window.finishStop());
  await resolve("Stop terminal", false);
  await resolve("Stop terminal");
  await button("Open Host sync").click();
  await list.waitFor({ state: "hidden" });
  assert.deepEqual(await p.evaluate(() => window.touched), [
    "second",
    "shell",
    "orphan",
    "editor",
    "host",
  ]);
  await p.evaluate(() => (window.checkError = true));
  await p.getByText(/Cannot check terminals/).waitFor();
  assert(await update.isDisabled());
  await p.evaluate(() => {
    window.checkError = false;
    window.hostError = true;
  });
  await p.getByText(/Host status unavailable/).waitFor();
  assert(await update.isDisabled());
  await p.evaluate(() => {
    window.hostError = false;
    window.late = true;
    window.calls = [];
  });
  await update.click();
  await list.getByText("Refine the menu").waitFor();
  assert.deepEqual(await p.evaluate(() => window.calls), ["flush"]);
  await p.evaluate(() => (window.rejectStop = true));
  await resolve("Stop job");
  await p.getByText(/Agent cancellation failed/).waitFor();
  await p.evaluate(() => (window.rejectStop = false));
  await resolve("Retry stop");
  await update.click();
  await p.getByText(/Installer test/).waitFor();
  assert.deepEqual(await p.evaluate(() => window.calls), [
    "flush",
    "flush",
    "download",
    "flush",
    "install",
  ]);
  console.log(
    "Update cancellation, second readiness check and installer handoff passed",
  );
});
