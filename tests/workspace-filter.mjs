import { addFromBranch, desktop } from "./harness.mjs";
import { join } from "node:path";
import { strict as assert } from "node:assert";
const branches = [
  "audio/knife-impacts",
  "audio/tavern-stems",
  "audio/room-tone",
  "audio/service-bell",
  "audio/spatial-mix",
  "camera/co-op-zoom",
  "camera/counter-occlusion",
  "camera/game-over",
  "camera/player-tracking",
  "controls/steam-deck",
  "controls/drop-item",
  "controls/joystick-aim",
  "controls/action-hints",
  "kitchen/restaurant-sunset",
  "kitchen/ingredient-spawn",
  "kitchen/sauce-vfx",
  "kitchen/pickup-radius",
  "kitchen/cook-timer",
  "kitchen/day-transition",
  "kitchen/recipe-rules",
  "kitchen/dining-room",
  "lighting/night-market",
  "lighting/bloom-pass",
  "lighting/restaurant-interior",
  "lighting/campfire",
  "network/join-during-round",
  "network/late-join",
  "network/controller-sync",
  "network/steam-lobby",
  "props/apron",
  "props/oven-mesh",
  "props/wood-cutting-board",
  "props/chalkboard",
  "ui/dialog-scale",
  "ui/hud-safe-area",
  "ui/controller-glyphs",
  "ui/kitchen-order-time-warning",
  "ui/results",
];
await desktop(
  "workspace-filter",
  async ({ p, title, btn, git, tmp, snap, label }) => {
    p.setDefaultTimeout(20000);
    const search = label("Filter workspaces");
    const items = p.locator(".workspaceList .branchrow");
    const current = (branch) =>
      p
        .locator(".top strong")
        .getByText(branch, { exact: true })
        .first()
        .waitFor();
    assert.equal(await search.count(), 0);
    await btn("New workspace");
    await label("Workspace prompt").fill("Restaurant lighting pass");
    await btn("Create empty workspace");
    await current("restaurant-lighting-pass");
    const rename = async (value) => {
      await title("Chat options");
      await btn("Rename chat");
      await label("Chat name").fill(value);
      await btn("Rename");
    };
    await rename("Check the neon signs");
    await label("Message").fill("unsent private fixture");
    await title("New chat");
    await rename("Lantern shadows");
    for (const branch of branches)
      git(
        "worktree",
        "add",
        "-q",
        "-b",
        branch,
        join(tmp, branch.replace("/", "-")),
      );
    await title("Refresh");
    assert.equal(await items.count(), 2);
    for (const branch of branches) await addFromBranch(p, branch);
    assert.equal(await items.count(), branches.length + 2);
    await p.keyboard.press("Control+1");
    await current("main");
    await p.keyboard.press("Control+Shift+k");
    await p.waitForFunction(
      () =>
        document.activeElement?.getAttribute("aria-label") ===
        "Filter workspaces",
    );
    await snap("workspace-many");
    await search.fill("title:restaurant lighting");
    await items.filter({ hasText: "Restaurant lighting pass" }).waitFor();
    await search.fill("branch:audio");
    assert.equal(await items.count(), 5);
    await search.press("ArrowDown");
    await p.keyboard.press("End");
    assert.equal(
      await items.last().evaluate((el) => document.activeElement === el),
      true,
    );
    await p.keyboard.press("Home");
    await p.keyboard.press("Shift+F10");
    await p
      .getByRole("menuitem", { name: "Pin workspace", exact: true })
      .click();
    await search.fill("kitchen");
    await snap("workspace-kitchen");
    await search.fill("branch:ui/results");
    await search.press("Enter");
    await current("ui/results");
    const main = items.filter({ hasText: "Main workspace" });
    await main.waitFor();
    const inView = (el) => {
      const rect = el.getBoundingClientRect();
      const box = el.closest(".navscroll").getBoundingClientRect();
      return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
    };
    assert.ok(await main.evaluate(inView));
    assert.ok(await items.filter({ hasText: "ui/results" }).evaluate(inView));
    await snap("workspace-scrolled");
    await search.fill("private fixture");
    assert.equal(await items.count(), 0);
    await search.press("Escape");
    await title("Open chats");
    await snap("workspace-chats");
    await search.fill("neon");
    assert.equal(await items.count(), 1);
    await search.press("Enter");
    await current("restaurant-lighting-pass");
    assert.equal(await label("Message").inputValue(), "unsent private fixture");
    await p.setViewportSize({ width: 440, height: 670 });
    await p.getByTitle("Show sidebar", { exact: true }).first().waitFor();
    await p.keyboard.press("Control+Shift+k");
    await search.fill("branch:network");
    assert.equal(await items.count(), 4);
    await snap("workspace-narrow");
    assert.equal(
      await p
        .locator(".workspaceList")
        .evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    );
    await search.press("ArrowDown");
    await p.keyboard.press("Enter");
    await p
      .locator(".statusBar")
      .getByText("network/controller-sync", { exact: true })
      .waitFor();
    await search.waitFor({ state: "hidden" });
    console.log(
      "40 real workspaces, branch, title, chat, keyboard, menu and narrow sidebar passed",
    );
  },
);
