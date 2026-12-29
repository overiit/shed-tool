import { writeFileSync } from "node:fs";
import { desktop } from "./harness.mjs";
import { join } from "node:path";
import assert from "node:assert/strict";

await desktop(
  "chat-navigation",
  async ({ p, btn, title, label, snap, git, tmp }) => {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1400,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const names = p.locator(".tabPair button[aria-pressed]");
    const nav = p.locator("aside").first();
    const status = p.locator(".statusBar");
    const tabs = async () =>
      (await names.allTextContents()).map((name) => name.trim());
    const current = async (name) => {
      await p
        .locator(".top strong")
        .getByText(name, { exact: true })
        .first()
        .waitFor();
      await p.getByText("Checking Git...").waitFor({ state: "hidden" });
    };
    await title("New chat");
    await title("New chat");
    assert.deepEqual(await tabs(), ["New chat 3", "New chat 2", "New chat"]);
    await names.nth(1).click({ button: "middle" });
    await p.locator("dialog button.primary").click();
    await title("New chat");
    assert.deepEqual(await tabs(), ["New chat 2", "New chat 3", "New chat"]);
    await title("Chat options");
    await btn("Reopen New chat 2");
    assert.equal(new Set(await tabs()).size, 4);
    await title("Chat options");
    await btn("Clear and start fresh");
    assert.equal(new Set(await tabs()).size, 4);
    await p.locator(".treeNav").getByText("Changes").waitFor();
    assert.equal(await status.getByText(/changes?/i).count(), 0);
    await title("Branches and history");
    await p.locator(".scHistory").waitFor();
    const side = join(tmp, "Cafe");
    git("switch", "-c", "work-in-progress");
    git("commit", "--allow-empty", "-m", "Not ready");
    git("worktree", "add", "-b", "cafe", side);
    git("-C", side, "commit", "--allow-empty", "-m", "Cafe only");
    await title("Refresh");
    const cafe = nav.locator(".branchrow").filter({ hasText: "cafe" });
    await cafe.click();
    await current("cafe");
    const head = (name) => git("rev-parse", name).trim();
    await title("Branches and history");
    await btn("New branch");
    await label("Branch name").fill("dessert");
    const branchDialog = p.locator("dialog[open]");
    assert.match(
      await branchDialog.locator("option:checked").innerText(),
      /Primary branch \(main\)/,
    );
    await branchDialog.locator("button.primary").click();
    await branchDialog.waitFor({ state: "detached" });
    assert.equal(head("dessert"), head("main"));
    assert.notEqual(head("dessert"), head("work-in-progress"));
    writeFileSync(join(side, "cafe-edit.txt"), "Local seats");
    await title("Refresh");
    await nav.getByText("Tasks").first().click();
    await status.getByText(/changes?/i).waitFor();
    await btn("New task");
    await label("Title").fill("Evening menu");
    await btn("Save");
    await p.locator(".boardItem").first().click();
    await btn("Start in new workspace");
    const base = label("Start from");
    await p.locator(".workspaceAdvanced summary").click();
    assert.equal(await base.inputValue(), "main");
    await base.selectOption("dessert");
    await label("Workspace prompt").fill("Keep this draft");
    await btn("Review changes");
    await p.locator(".newTreePage").waitFor({ state: "detached" });
    await title("Back");
    await label("Workspace prompt").waitFor();
    assert.equal(
      await label("Workspace prompt").inputValue(),
      "Keep this draft",
    );
    await p.locator(".workspaceAdvanced summary").click();
    assert.equal(await base.inputValue(), "dessert");
    git("branch", "-d", "dessert");
    await title("Refresh");
    await p.getByText(/The selected base dessert is unavailable/).waitFor();
    assert.equal(
      await p
        .getByRole("button", { name: "Create empty workspace" })
        .isDisabled(),
      true,
    );
    await base.selectOption("main");
    await btn("Create empty workspace");
    await current("evening-menu");
    assert.equal(head("evening-menu"), head("main"));
    assert.notEqual(head("cafe"), head("main"));
    await btn("New workspace");
    await label("Workspace prompt").fill("Cafe lighting");
    await p.locator(".workspaceAdvanced summary").click();
    await base.selectOption("cafe");
    const startForm = p.locator(".newTreePage");
    await startForm
      .locator(".sourceVersion strong")
      .filter({ hasText: "cafe" })
      .waitFor();
    assert.equal(await label("Workspace prompt").inputValue(), "Cafe lighting");
    await btn("Create empty workspace");
    await current("cafe-lighting");
    assert.equal(head("cafe-lighting"), head("cafe"));
    await btn("Switch to Evening menu");
    await current("evening-menu");
    await label("Message").fill(
      "Review the dinner menu and suggest two ways to make the prices easier to read.",
    );
    await p.mouse.move(900, 130);
    await snap("chat-navigation");
    console.log(
      "Tab reuse, branch history, task base, explicit base and workspace switching passed",
    );
  },
);
