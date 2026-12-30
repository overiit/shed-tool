import { desktop, moreTools } from "./harness.mjs";
import assert from "node:assert/strict";
await desktop("workbench", async ({ p, btn, title, snap }) => {
  const esc = () => p.keyboard.press("Escape");
  await btn("Settings");
  await snap("settings-general");
  await btn("AI accounts");
  await p.getByLabel("Codex profile").first().waitFor();
  await snap("settings-ai");
  await esc();
  await title("Agent and model");
  await snap("model-picker");
  await esc();
  await title("Project actions");
  await snap("project-actions");
  await esc();
  await title("New chat");
  const tabs = p.locator(".tabPair");
  const names = await tabs.locator("button[aria-pressed]").allTextContents();
  assert.equal(new Set(names).size, 2);
  await tabs.last().click({ button: "middle" });
  await p.locator("dialog").getByText("Close chat?").waitFor();
  await snap("chat-confirm");
  await p.locator("dialog button.primary").click();
  assert.equal(await tabs.count(), 1);
  await p.keyboard.press("Control+p");
  await p.locator("dialog input").first().fill("card.gd");
  await p.locator("dialog").getByText("card-asd.gd").first().waitFor();
  await snap("quicksearch");
  await esc();
  if (await p.locator("dialog[open]").count()) await esc();
  await moreTools(p);
  await p.locator("aside").getByText("Tasks").first().click();
  await btn("New task");
  await snap("new-task");
  await esc();
  await btn("New workspace");
  await p.getByLabel("Workspace prompt").fill("Test branch");
  await btn("Create empty workspace");
  await p.locator(".top strong").getByText("test-branch").first().waitFor();
  await p.locator(".switcher").click();
  await p.locator(".projectMenu button").first().click();

  await p.locator(".top strong").getByText("test-branch").first().waitFor();
  console.log(
    "Settings, chat tabs, task editor, search and keeping the active workspace passed",
  );
});
