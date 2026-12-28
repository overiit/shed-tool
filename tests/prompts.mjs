import { desktop } from "./harness.mjs";
import { strict as assert } from "node:assert";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

await desktop(
  "prompts",
  async ({ p, btn, title, label, snap, restart, tmp }) => {
    const open = async () => {
      await title("Attach files");
      await btn("Prompt library");
    };
    const preview = async (name, expected) => {
      await title(name + ".prompt.txt");
      const dialog = p.getByRole("dialog", { name: "File preview" });
      await dialog.getByText(expected, { exact: false }).first().waitFor();
      await snap("prompt-preview");
      await dialog.getByTitle("Close", { exact: true }).click();
    };
    const name = "Serving review";
    const text =
      "Inspect serving limits for the station. Explain any mismatch.";
    await open();
    await snap("prompt-library");
    await btn("New prompt");
    await label("Name").fill(name);
    await p.getByRole("textbox", { name: "Instructions" }).fill(text);
    await snap("prompt-new");
    await btn("Save and attach");
    await open();
    await title("Attach prompt " + name);
    assert.equal(await p.locator(".composer .draftFile").count(), 1);
    await p.waitForTimeout(500);
    p = await restart();
    await preview(name, "Inspect serving limits");
    await open();
    await label("Find a prompt").fill("Serving");
    await p.locator(".promptGroups").getByText(name, { exact: true }).click();
    await p
      .getByRole("textbox", { name: "Instructions" })
      .fill("Use revised serving limits for the station.");
    await btn("Save");
    await title("Close");
    await preview(name, "Inspect serving limits");
    await title("Agent and model");
    await btn("Claude Code default");
    await btn("Settings");
    await btn("Project setup");
    await p.getByLabel("Repository health").uncheck();
    await p.getByLabel("Project guide").check();
    await snap("prompt-setup");
    await btn("Continue to workspace");
    await label("Workspace prompt").waitFor();
    assert.match(await label("Workspace prompt").inputValue(), /setup/i);
    await p.locator(".workspaceAdvanced summary").click();
    await p.getByLabel("Name with Claude Code using prompt text").waitFor();
    assert.equal(
      await p.getByTitle("Read-only review").getAttribute("aria-pressed"),
      "true",
    );
    await snap("prompt-workspace");
    await preview("Project setup", "contributor guide");
    await open();
    await title("Attach prompt " + name);
    await label("Workspace prompt").fill("Inspect the project now");
    await title("Agent and model");
    await btn("Codex default");
    await p.getByLabel("Name with Codex using prompt text").uncheck();
    assert(!existsSync(join(tmp, "input-1")));
    await btn("Start in new workspace");
    await p
      .getByText("Kitchen geometry inspected.", { exact: false })
      .first()
      .waitFor();
    const request = readFileSync(join(tmp, "input-1"), "utf8");
    assert(request.includes("Inspect the project now"));
    assert(request.includes("Use revised serving limits"));
    assert(request.includes("contributor guide"));
    assert(!request.includes("Check the Git configuration"));
    assert(request.includes("SHED_ACTION: Title | command"));
    assert.match(
      readFileSync(join(tmp, "args-1"), "utf8"),
      /--sandbox read-only/,
    );
    await title("Stop");
    await p.getByText("interrupted", { exact: true }).first().waitFor();
    await open();
    await p.locator(".promptGroups").getByText(name, { exact: true }).click();
    await title("Delete prompt");
    await btn("Continue");
    assert.equal(
      await p.locator(".promptGroups").getByText(name, { exact: true }).count(),
      0,
    );
    console.log(
      "Prompt library, restart, attachment snapshots, editable setup and agent delivery passed",
    );
  },
);
