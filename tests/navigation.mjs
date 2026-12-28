import { desktop } from "./harness.mjs";
import assert from "node:assert/strict";
await desktop("navigation", async ({ p, btn, label, title, snap }) => {
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(String(e));
    console.log(e.stack);
  });
  const key = (s) => p.keyboard.press(s);
  const action = (name) =>
    p.getByRole("menuitem", { name, exact: true }).click();
  await key("F1");
  await p.getByPlaceholder("Find a command").fill("files");
  await snap("commands");
  await key("Escape");
  await key("Control+f");
  await label("Find on page").fill("comments");
  await key("Escape");
  await p.locator(".branchrow").first().click({ button: "right" });
  await action("Explore files");
  await label("Find a file").waitFor();
  await key("Control+Shift+f");
  await label("Search file contents").waitFor();
  await key("Control+Shift+f");
  await title("Back");
  await btn("Chat");
  await btn("Files");
  await btn("Assets");
  await title("Close assets");
  await p.locator(".fileEditor").waitFor();
  await btn("Chat");
  await btn("Assets");
  await p.locator(".shelfTile").first().click({ button: "right" });
  await snap("asset-menu");
  await action("Copy");
  await p.getByRole("menuitem", { name: "Copy image", exact: true }).waitFor();
  await key("ArrowLeft");
  await action("Attach to chat");
  await p.locator(".composer .draftFile").first().waitFor();
  await title("Close assets");
  await btn("Switch project");
  await p.getByText("More projects", { exact: false }).first().click();
  await label("Project folder").waitFor();
  await key("Escape");
  await btn("Settings");
  await btn("Design system");
  await label("Component group").selectOption("Agent activity");
  await btn("States");
  await snap("lab-states");
  assert.equal(await p.locator(".lab .activity").count(), 4);
  await label("Component group").selectOption("Rich replies");
  await snap("lab-replies");
  assert.deepEqual(errors, []);
  console.log(
    "Quick commands, right click, attachments, search and design system passed",
  );
});
