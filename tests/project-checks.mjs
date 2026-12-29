import { desktop } from "./harness.mjs";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

await desktop(
  "project-checks",
  async ({ p, git, title, label, btn, repo, restart, snap }) => {
    const file = join(repo, "card-asd.gd");
    rmSync(join(repo, "project.godot"));
    writeFileSync(join(repo, ".gitignore"), "fail.txt\n");
    writeFileSync(
      join(repo, "checks.cmd"),
      "@echo off\r\nif exist fail.txt exit /b 9\r\necho All tests passed\r\nexit /b 0\r\n",
    );
    git("add", ".");
    git("commit", "-m", "Add project checks");
    await title("Refresh");
    await delay(800);
    const panel = () => p.getByRole("dialog", { name: "Project checks" });
    const row = (kind) => panel().getByRole("region", { name: kind });
    const status = async (text) =>
      p
        .locator(".statusBar .checksButton")
        .filter({ hasText: text })
        .waitFor({ timeout: 20000 });
    const open = () => title("Project checks");
    const close = () => p.keyboard.press("Escape");
    const action = async (name) =>
      panel().getByRole("button", { name, exact: true }).click();
    async function setup(slot, name, cmd) {
      await open();
      await action("Set up " + slot);
      await btn("Enter a command");
      await label("Action name").fill(name);
      await label("Shell command").fill(cmd);
      await btn("Save shortcut");
    }
    async function run(name) {
      await open();
      await action(name);
      await p
        .locator(".terminalPanel:visible")
        .getByRole("tab", { selected: true })
        .filter({ hasText: /Done|Exit 9/ })
        .waitFor({ timeout: 20000 });
      await btn("Hide");
    }
    await status("Not checked");
    await setup("tests", "Recipe tests", "checks.cmd");
    await setup("build", "Build kitchen", "echo Kitchen built");
    await run("Run tests");
    await status("1 of 2 passed");
    await run("Run build");
    await status("Checks passed");
    await open();
    await row("Tests").getByText("Passed", { exact: true }).waitFor();
    await snap("checks-passed");
    await close();
    const marker = await p.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith("shed.checks.v1."))
        .map((k) => localStorage.getItem(k)),
    );
    assert.equal(marker.length, 2);
    assert(!marker.join("").match(/Kitchen built|checks.cmd|tests passed/i));
    await delay(450);
    p = await restart();
    await status("Checks passed");
    writeFileSync(file, "var speed = 13\n");
    await title("Refresh");
    await status("Out of date");
    await open();
    await row("Tests")
      .getByText(/Files changed/)
      .waitFor();
    await snap("checks-stale");
    await close();
    await run("Rerun tests");
    writeFileSync(file, "var speed = 14\n");
    await title("Refresh");
    await open();
    await row("Tests")
      .getByText(/Files changed/)
      .waitFor();
    await close();
    git("switch", "-c", "playtest");
    await title("Refresh");
    await p.locator(".top strong").getByText("playtest").first().waitFor();
    await open();
    await row("Tests")
      .getByText(/Different branch/)
      .waitFor();
    await close();
    writeFileSync(join(repo, "fail.txt"), "fail");
    await run("Rerun tests");
    await p.locator(".statusBar .checkFailure").waitFor();
    await open();
    await row("Tests").getByText("Failed", { exact: true }).waitFor();
    await snap("checks-failed");
    await close();
    p = await restart();
    await status("Checks failed");
    await open();
    await row("Tests").getByText("Output closed").waitFor();
    await close();
    rmSync(join(repo, "fail.txt"));
    await run("Rerun tests");
    await run("Rebuild");
    await status("Checks passed");
    assert.equal(readFileSync(file, "utf8"), "var speed = 14\n");
    await open();
    await row("Tests").getByRole("button", { name: "Edit" }).click();
    await label("Shell command").fill("echo Updated");
    await btn("Save shortcut");
    await status("Out of date");
    await open();
    await row("Tests")
      .getByText(/Command changed/)
      .waitFor();
    await close();
    await p.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("shed.checks.v1.")) {
          Storage.prototype.setItem = original;
          throw new DOMException("Test quota", "QuotaExceededError");
        }
        return original.call(this, key, value);
      };
    });
    await run("Rerun tests");
    await status("1 of 2 passed");
    await open();
    await row("Tests").getByText("No result", { exact: true }).waitFor();
    await close();
    await btn("New workspace");
    await label("Workspace prompt").fill("Follow up");
    await btn("Create empty workspace");
    await p.locator(".top strong").getByText("follow-up").first().waitFor();
    await status("Not checked");
    console.log(
      "Project checks passed: setup, approval, restart, content and branch changes, failures and reruns.",
    );
  },
);
