import { desktop } from "./harness.mjs";
import assert from "node:assert/strict";
await desktop("actions", async ({ p, label, title, btn, snap }) => {
  await label("Message").fill("Suggest kitchen commands");
  await title("Send");
  const proposals = p.locator(".proposals button");
  await proposals.nth(1).waitFor();
  await snap("suggested-actions");
  assert.equal(await proposals.count(), 2);
  await btn("Review action: Test kitchen");
  await snap("action-review");
  await btn("Save action");
  await title("Project actions");
  await p
    .locator(".launchList")
    .getByText("Test kitchen", { exact: false })
    .first()
    .click();
  await btn("Run in terminal");
  await p
    .locator(".xterm-rows:visible")
    .getByText(/127.0.0.1/)
    .first()
    .waitFor();
  const pane = p.locator(".terminalPanel:visible");
  const dock = await pane.boundingBox();
  const composer = await p.locator(".chatDock").boundingBox();
  assert(dock.y >= composer.y + composer.height - 1);
  await snap("docked-run");
  await btn("Hide");
  await title("Project actions");
  await p
    .locator(".launchList")
    .getByText(/Stop Test kitchen/)
    .click();
  await title("Terminal");
  await p
    .locator(".terminalTabs:visible")
    .getByText(/Test kitchen.*Stopped/)
    .waitFor();
  await snap("docked-stop");
  console.log(
    "Action suggestions, save, run, dock, hide, stop and logs passed",
  );
});
