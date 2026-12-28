import { execFileSync } from "node:child_process";
import { desktop } from "./harness.mjs";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

await desktop(
  "handoff",
  async ({ p, btn, title, label, snap, repo, tmp, git, restart }) => {
    const log = (kind, n) => readFileSync(join(tmp, kind + "-" + n), "utf8");
    const prompt = (n) => log("input", n);
    const team = "Teammate note 9438";
    const question = "Show me the kitchen";
    const choose = async (provider, handoff = true) => {
      await title("Agent and model");
      await btn(provider + " default");
      if (handoff) await btn("Stop and continue with " + provider);
    };
    const response = async (text, activity) => {
      const row = p.locator("article").filter({ hasText: text });
      await row.locator(".prose").waitFor();
      await row.locator("summary").first().click();
      if (activity.some((line) => line.endsWith("_tokens")))
        await row
          .getByText(/^Tokens:/)
          .first()
          .click();
      for (const line of activity)
        await row
          .locator(".activity")
          .getByText(line.replace(/^(tool|subagent) /, ""), { exact: false })
          .first()
          .waitFor();
      return row;
    };
    function interrupted(n) {
      const pid = Number(log("process", n));
      assert(Number.isInteger(pid) && pid > 0);
      const image = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "(Get-Process -Id " +
            pid +
            " -ErrorAction SilentlyContinue).Path; exit 0",
        ],
        { windowsHide: true, encoding: "utf8" },
      ).trim();
      assert.notEqual(
        image.toLowerCase(),
        join(tmp, "bin", n === 1 ? "codex.exe" : "claude.exe").toLowerCase(),
      );
    }
    await title("Allow subagents");
    await label("Message").fill(question);
    await title("Generate image with Codex");
    await title("Send");
    const first = await response("Kitchen geometry inspected.", [
      "tool inspect kitchen",
      "subagent spawn_agent reviewer",
    ]);
    if (process.argv.includes("--reload")) {
      await btn("Settings");
      await btn("Change license");
      await btn("Use commercially");
      await label("Commercial license").fill("test");
      await btn("Continue");
      await p.keyboard.press("Escape");
      assert(
        await first
          .getByText("Kitchen geometry inspected.", { exact: false })
          .count(),
      );
      await p.reload();
      await p.locator(".treeNav").waitFor();
      await p
        .locator("article")
        .getByText("interrupted", { exact: true })
        .waitFor();
      interrupted(1);
      console.log("License update and reload cancellation passed");
      return;
    }
    assert.match(prompt(1), /Generate an image using image generation/);
    assert.match(log("args", 1), /--subagents/);
    await first.getByTitle("Reply to message").click();
    await p.getByPlaceholder("Reply to teammates only").fill(team);
    const pane = p.locator(".discussionPane");
    const composer = p.locator(".composer");
    async function previewThreadFile() {
      await pane.getByTitle("team-only.png", { exact: true }).click();
      const dialog = p.getByRole("dialog", { name: "File preview" });
      await dialog
        .locator("img")
        .first()
        .evaluate((el) => el.decode());
      await dialog.getByTitle("Close", { exact: true }).click();
      assert.equal(await composer.locator(".draftFile").count(), 0);
    }
    await pane
      .locator("input[type=file]")
      .first()
      .setInputFiles({
        name: "team-only.png",
        mimeType: "image/png",
        buffer: readFileSync(join(repo, "dish.png")),
      });
    await previewThreadFile();
    await title("Close thread");
    await first.getByTitle("Reply to message").click();
    assert.equal(
      await p.getByPlaceholder("Reply to teammates only").inputValue(),
      team,
    );
    await p
      .locator(".discussionPane")
      .getByRole("button", { name: "Reply", exact: true })
      .click();
    await p.locator(".threadMsg").filter({ hasText: team }).waitFor();
    await previewThreadFile();
    await pane
      .getByRole("button", { name: "Attach to chat", exact: true })
      .click();
    await pane
      .getByRole("button", { name: "Attach selected", exact: true })
      .click();
    for (const file of ["thread.md", "team-only.png"]) {
      await composer.getByTitle("Remove " + file).click();
    }
    await title("Close thread");
    await choose("Claude Code");
    const second = await response("Warm lighting selected.", [
      "tool Read demo.tscn",
      "subagent Verified lighting.",
    ]);
    await first.getByText("interrupted", { exact: true }).waitFor();
    interrupted(1);
    assert.match(log("args", 2), /--forward-subagent-text/);
    assert.match(prompt(2), /Kitchen geometry inspected/);
    const tools = prompt(2).match(/are in (.+tool-results\.jsonl)\./);
    assert(tools);
    const context = readFileSync(tools[1], "utf8");
    assert.match(context, /Lighting setup ready/);
    assert(!context.includes("private-kitchen-value"));
    assert(!prompt(2).includes("private-kitchen-value"));
    assert.match(prompt(2), /spawn_agent reviewer/);
    await snap("handoff-claude");
    await choose("Codex");
    const third = await response("Preview generated.", [
      "tool Generate image",
      "input_tokens",
    ]);
    await second.getByText("interrupted", { exact: true }).waitFor();
    interrupted(2);
    assert.match(log("args", 3), /--enable image_generation/);
    assert.match(prompt(3), /Warm lighting selected/);
    assert.equal(prompt(3).match(/Warm lighting selected/g).length, 1);
    assert(!prompt(3).includes("Unpublished"));
    assert.match(prompt(3), /Verified lighting/);
    const img = third.locator("img").first();
    await img.waitFor();
    await img.evaluate((el) => el.decode());
    assert.deepEqual(
      readFileSync(join(repo, ".shed", "generated", "preview.png")),
      readFileSync(join(repo, "dish.png")),
    );
    await btn("Dish");
    await p
      .locator("dialog img")
      .first()
      .evaluate((img) => img.decode());
    await p.keyboard.press("Escape");

    await snap("handoff-image");
    await choose("Claude Code", false);
    await label("Message").fill("Review that preview");
    await title("Send");
    await response("Image reviewed.", ["output_tokens"]);
    assert.match(prompt(4), /preview.png/);
    assert.match(prompt(4), /Preview generated/);
    for (const n of [2, 3, 4]) {
      assert(prompt(n).includes(question));
      assert(!prompt(n).includes(team));
      assert(!prompt(n).includes("team-only.png"));
      assert(prompt(n).includes("Kitchen geometry inspected."));
    }
    git("config", "core.excludesFile", join(tmp, "ignore"));
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(tmp, "ignore"), ".shed/\n");
    await third.getByTitle("Attach elsewhere").first().click();
    await btn("Start in new workspace");
    await choose("Codex", false);
    await label("Workspace prompt").fill("Brighten the garden");
    await p.locator(".workspaceAdvanced summary").click();
    await p.getByLabel("Name with Codex using prompt text").check();
    await btn("Start in new workspace");
    await response("Workspace ready.", ["input_tokens"]);
    await p
      .locator(".top strong")
      .getByText("garden-lantern")
      .first()
      .waitFor();
    const tree = git("worktree", "list", "--porcelain")
      .split(/\r?\n\r?\n/)
      .find((t) => t.includes("refs/heads/garden-lantern"));
    const root = tree.match(/^worktree (.*)$/m)[1].trim();
    assert.equal(
      readFileSync(join(root, "lantern.txt"), "utf8"),
      "test workspace",
    );
    assert(!existsSync(join(repo, "lantern.txt")));
    assert.match(log("args", 5), /--sandbox read-only/);
    assert.match(prompt(6), /preview.png/);
    assert.match(prompt(6), /Brighten the garden/);
    assert(!prompt(6).includes(question));
    await snap("handoff-workspace");
    await label("Message").fill("Simulate model issue");
    await title("Send");
    await p
      .locator("article .prose")
      .filter({ hasText: "Fixture rejected model" })
      .waitFor();
    assert(
      !(await p.locator("body").textContent()).includes("should-not-display"),
    );
    const failed = p.locator("article").filter({ hasText: "Partial preview." });
    await failed.getByText("Request failed", { exact: true }).waitFor();
    await failed
      .getByAltText("recovered.png")
      .evaluate((image) => image.decode());
    assert.deepEqual(
      readFileSync(join(root, ".shed", "generated", "recovered.png")),
      readFileSync(join(root, "dish.png")),
    );
    await choose("Claude Code", false);
    await btn("Continue with Claude Code");
    await response("Recovery checked.", ["output_tokens"]);
    assert.match(prompt(8), /recovered.png/);
    assert.match(prompt(8), /Partial preview/);
    assert(!prompt(8).includes("should-not-display"));
    await failed.getByTitle("Reply to message").click();
    await p.getByPlaceholder("Reply to teammates only").fill("Private draft");
    await title("Close thread");
    await p.waitForTimeout(500);
    const reopened = await restart();
    await reopened
      .getByAltText("recovered.png")
      .first()
      .evaluate((image) => image.decode());
    await snap("media-restart");
    await reopened
      .locator("article")
      .filter({ hasText: "Partial preview." })
      .getByTitle("Reply to message")
      .click();
    assert.equal(
      await reopened.getByPlaceholder("Reply to teammates only").inputValue(),
      "Private draft",
    );
    await title("Close thread");
    await btn("Claude Code / Usage");
    await reopened.getByLabel("Usage period").selectOption("0");
    await reopened.locator(".usageStats .serverTool summary").first().click();
    await reopened
      .locator("dialog")
      .getByText(/cached\),/)
      .first()
      .waitFor();
    await snap("usage");
    console.log("Desktop handoff and ignored media restart passed");
  },
);
