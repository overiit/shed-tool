import { desktop, moreTools } from "./harness.mjs";
import { join } from "node:path";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
await desktop(
  "workflows",
  async ({ p, label, title, btn, snap, repo, tmp }) => {
    mkdirSync(join(repo, "tools"));
    writeFileSync(
      join(repo, "tools", "build.ps1"),
      'param([string]$Mode)\nWrite-Output "PS_BUILD_$Mode"\n',
    );
    await title("Project actions");
    await btn("More actions");
    await btn("Add action");
    await label("Action name").fill("Build");
    await label("Shell command").fill(
      './tools/build.ps1 -Mode "Development run"',
    );
    await btn("Run in terminal");
    await p
      .locator(".xterm-rows:visible")
      .getByText(/PS_BUILD_Development run/)
      .first()
      .waitFor();
    await btn("Hide");
    await moreTools(p);
    await p.locator("aside").getByText("Tasks").first().click();
    await btn("Assets");
    await p.locator(".assetPage .shelfTile").first().waitFor();
    await title("Close assets");
    await btn("New task");
    await label("Title").fill("Improve lobby");
    await btn("Start in new workspace");
    await label("Workspace prompt").waitFor();
    assert.equal(await label("Workspace prompt").inputValue(), "");
    await p
      .locator(".draftFile")
      .filter({ hasText: "Improve lobby" })
      .waitFor();
    assert(!(await label("Start from").isVisible()));
    await snap("workspace-task");
    await p.locator(".workspaceAdvanced summary").click();
    await label("Start from").waitFor();
    await btn("Start in new workspace");
    await p
      .locator(".taskJump")
      .getByText("Improve lobby", { exact: false })
      .or(p.locator(".taskJump"))
      .first()
      .waitFor();
    await p
      .getByText("Kitchen geometry inspected.", { exact: false })
      .first()
      .waitFor();
    assert.match(
      readFileSync(join(tmp, "input-1"), "utf8"),
      /Attached Shed task.*\nImprove lobby/,
    );
    await p.locator(".taskJump").first().click();
    await label("Title").waitFor();
    console.log(
      "PowerShell script, global assets, task snapshot, link and advanced settings passed",
    );
  },
);
