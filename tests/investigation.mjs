import { desktop } from "./harness.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync, writeFileSync } from "node:fs";

await desktop(
  "investigation",
  async ({ p, btn, title, label, git, snap, restart, repo }) => {
    const ticket = await p.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d");
      const box = (color, x, y, w, h, r = 0) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
        ctx.fill();
      };
      box("#45554e", 0, 0, 640, 360);
      for (let x = 0; x < 640; x += 80)
        for (let y = 0; y < 360; y += 80) box("#51635b", x, y, 77, 77, 5);
      box("#332d29", 0, 44, 640, 21);
      box("#b09e84", 0, 44, 640, 10);
      box("#3d4037", 88, 78, 476, 228, 12);
      box("#fff5d9", 82, 71, 476, 225, 12);
      for (const x of [128, 485]) box("#35322c", x, 33, 28, 58, 7);
      ctx.fillStyle = "#615c4c";
      ctx.font = "bold 19px sans-serif";
      ctx.fillText("UP NEXT     /     TABLE  3", 111, 133);
      ctx.fillStyle = "#352e26";
      ctx.font = "bold 39px sans-serif";
      ctx.fillText("Cheeseburger", 110, 200);
      box("#d8cbb1", 112, 239, 390, 9, 5);
      box("#d1753a", 112, 239, 255, 9, 5);
      box("#d68243", 411, 148, 106, 65, 21);
      box("#543629", 404, 183, 120, 21, 10);
      box("#f6cb68", 407, 176, 114, 11, 4);
      box("#87a253", 403, 166, 122, 12, 6);
      box("#eead55", 410, 133, 108, 32, [24, 24, 3, 3]);
      const first = canvas.toDataURL().split(",")[1];
      box("#fff5d9", 102, 102, 428, 171);
      ctx.fillStyle = "#352e26";
      ctx.font = "bold 38px sans-serif";
      ctx.fillText("Service complete", 116, 179);
      ctx.font = "22px sans-serif";
      ctx.fillText("Next round in 10 seconds", 116, 225);
      return [first, canvas.toDataURL().split(",")[1]];
    });
    writeFileSync(join(repo, "dish.png"), Buffer.from(ticket[0], "base64"));
    writeFileSync(join(repo, "break.png"), Buffer.from(ticket[1], "base64"));
    const state = () => [
      git("worktree", "list", "--porcelain"),
      git("status", "--short"),
      git("diff"),
    ];
    const initial = state();
    const tasks = () =>
      p.locator(".navscroll").getByText("Tasks").first().click();
    const pool = () =>
      p.locator(".researchMode").getByText("Suggestion pool").click();
    const card = (name) =>
      p
        .locator(".proposal")
        .filter({ has: p.locator(".proposalText").filter({ hasText: name }) });
    const preview = "Show the next order";
    const second = "Mark the pickup zone";
    await tasks();
    await btn("Suggestion pool");
    await snap("investigation-empty");
    await btn("Start an investigation");
    await label("Concept images").check();
    await label("Concept image limit").selectOption("2");
    await label("Message").fill(
      "How can the players tell when a dish is ready?",
    );
    await p
      .locator(".composer input[type=file]")
      .first()
      .setInputFiles(join(repo, "card-asd.gd"));
    await snap("investigation-question");
    await title("Send");
    await p
      .getByText("Added 3 suggestions for review:", { exact: false })
      .first()
      .waitFor();
    await pool();
    await card(preview)
      .locator("img")
      .evaluate((el) => el.decode());
    assert.equal(await p.locator(".proposal").count(), 3);
    await card(second).getByText("card-asd.gd").waitFor();
    await p.locator(".toast").waitFor({ state: "hidden" });
    await snap("investigation-pool");
    await btn("Project docs");
    for (const [name, text] of [
      ["Review brief", "Order must be readable."],
      ["Unrelated research", "Hold for legal"],
    ]) {
      await btn("New doc");
      await label("Title").fill(name);
      await label("Description").fill(text);
      await btn("Save");
    }
    await tasks();
    await card(preview).getByText("Use as reference").click();
    await p
      .locator(".composer .draftFile")
      .getByText("concept-1.png")
      .waitFor();
    assert(!(await label("Concept images").isChecked()));
    await btn("References");
    await p.getByRole("checkbox", { name: "Review brief" }).check();
    await p
      .locator(".referenceImages img")
      .nth(1)
      .evaluate((el) => el.decode());
    await p.getByRole("checkbox", { name: "concept-2.png" }).check();
    await p.getByRole("checkbox", { name: "concept-2.png" }).uncheck();
    assert(
      await p.getByRole("checkbox", { name: "concept-1.png" }).isChecked(),
    );
    await snap("investigation-context");
    await btn("Add to draft");
    await label("Message").fill("Compare the ticket with the brief.");
    assert.equal(await p.locator(".composer .draftFile").count(), 2);
    await title("Send");
    await p
      .getByText("I checked the selected ticket and brief.", { exact: false })
      .first()
      .waitFor();
    await pool();
    await title("Inspect suggestions");
    const detail = p.locator(".proposalDetail");
    const choice = (name) =>
      p.locator(".proposalList").getByRole("button", { name, exact: true });
    await choice(preview).click();
    await detail.locator("img").evaluate((el) => el.decode());
    await snap("investigation-inspect");
    await detail.getByTitle("Preview " + preview).click();
    await p.locator("dialog.mediaDialog img").first().waitFor();
    await p.keyboard.press("Escape");
    await choice(preview).focus();
    await p.keyboard.press("Home");
    const titles = await p.locator(".proposalList strong").allTextContents();
    await detail.getByText(titles[0]).waitFor();
    await p.keyboard.press("ArrowDown");
    await detail.getByText(titles[1]).waitFor();
    await p.keyboard.press("End");
    await detail.getByText(titles.at(-1)).waitFor();
    await label("Find a suggestion").fill("pickup");
    assert.equal(await p.locator(".proposalList button").count(), 1);
    await detail.getByText("card-asd.gd").click();
    await p.locator("dialog[open]").first().waitFor();
    await p.keyboard.press("Escape");
    await title("Clear search");
    await title("Source investigation");
    await p.locator(".threadOption").filter({ hasText: "All threads" }).click();
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 760,
      height: 740,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await choice(second).click();
    await snap("investigation-compact");
    assert(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await detail.getByTitle("Dismiss suggestion").click();
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "Dismiss", exact: true })
      .click();
    assert.equal(await p.locator(".proposalList button").count(), 2);
    await btn("Dismissed");
    await detail.getByText("Restore").click();
    await btn("Back to suggestions");
    await title("Suggestion cards");
    await btn("Board");
    assert.equal(await p.locator(".boardItem").count(), 0);
    await btn("Suggestion pool");
    await card(second).getByTitle("Dismiss suggestion").click();
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "Dismiss", exact: true })
      .click();
    await btn("Dismissed");
    await card(second).getByText("Restore").click();
    await btn("Back to suggestions");
    await card(preview).getByText("Accept as task").click();
    await btn("Board");
    await p.locator('[data-stage="0"] .boardItem').getByText(preview).waitFor();
    assert.equal(await p.locator(".boardItem").count(), 1);
    await btn("Suggestion pool");
    await card(second).getByText("Refine in chat").click();
    assert.match(await label("Message").inputValue(), /Explore alternatives/);
    assert(!(await label("Concept images").isChecked()));
    await title("Send");
    await p
      .getByText("Ring a service bell", { exact: false })
      .first()
      .waitFor();
    await pool();
    await card("Ring a service bell").waitFor();
    assert.equal(await p.locator(".proposal").count(), 3);
    assert.deepEqual(state(), initial);
    assert(!existsSync(join(repo, ".shed", "generated", "concept.png")));
    await btn("Board");
    await p.locator(".boardItem").first().click();
    await p.getByTitle("concept-1.png", { exact: true }).click();
    await p
      .locator("dialog.mediaDialog img")
      .first()
      .evaluate((el) => el.decode());
    await p.keyboard.press("Escape");
    await p.keyboard.press("Escape");
    await p.locator(".branchrow").first().click();
    await p.waitForTimeout(500);
    p = await restart();
    await tasks();
    await btn("Suggestion pool");
    await card("Ring a service bell").waitFor();
    assert.equal(await p.locator(".proposal").count(), 3);
    await card("Ring a service bell")
      .locator(".proposalParent")
      .getByText(second)
      .waitFor();
    await p.locator(".branchrow").first().click();
    await p.locator(".treeNav").waitFor();
    await p.waitForTimeout(500);
    git("switch", "-c", "service");
    p = await restart();
    await tasks();
    await btn("Suggestion pool");
    await card(second).getByTitle("Open investigation").click();
    await p
      .locator("dialog .teamPreview")
      .getByText(/Kitchen feedback/)
      .waitFor();
    await p.keyboard.press("Escape");
    await card(second).getByText("Refine in chat").click();
    await p.getByText("service", { exact: true }).last().waitFor();
    await snap("investigation-transcript");
    await btn("Refine on this workspace");
    assert.match(await label("Message").inputValue(), /Explore alternatives/);
    await p
      .locator(".composer")
      .getByText(second, { exact: false })
      .first()
      .waitFor();
    assert.equal(git("branch", "--show-current").trim(), "service");
    await btn("Project docs");
    await btn("New doc");
    await label("Title").fill("Pickup rules");
    await label("Description").fill("Leave space for two chefs.");
    await btn("Save");
    await tasks();
    await btn("Board");
    await btn("New task");
    await label("Title").fill("Highlight the pickup zone");
    await label("Description").fill(
      "Keep the counter visible to both players.",
    );
    await btn("Save");
    await btn("Suggestion pool");
    await card(second)
      .getByText("Similar task / Highlight the pickup zone")
      .click();
    await p.getByRole("checkbox", { name: "Ring a service bell" }).check();
    await p.getByText("Recent commits / service").click();
    await p
      .getByLabel(/^Commit /)
      .first()
      .check();
    await snap("idea-review");
    await btn("Add to task");
    assert.equal(await p.locator(".proposal").count(), 1);
    await btn("Board");
    assert.equal(await p.locator(".boardItem").count(), 2);
    await p
      .locator(".boardItem")
      .filter({ hasText: "Highlight the pickup zone" })
      .click();
    await p.getByText("card-asd.gd", { exact: true }).first().waitFor();
    await p.locator(".ideaSources").getByText(second).waitFor();
    assert.equal(await p.locator(".ideaSources button").count(), 2);
    assert.match(await label("Description").innerText(), /Commit /);
    await p.keyboard.press("Escape");
    await btn("Suggestion pool");
    await card("Pause between rounds").getByText("Review & combine").click();
    await label("Task title").fill("highlight the Pickup zone!");
    assert(await p.getByRole("button", { name: "Create task" }).isDisabled());
    await btn("Evidence only");
    await p.getByText(/^Project docs \(/).click();
    await p.getByRole("checkbox", { name: "Document / Pickup rules" }).check();
    await p.getByText("Recent commits / service").click();
    await p
      .getByLabel(/^Commit /)
      .first()
      .check();
    await btn("Add evidence");
    await card("Pause between rounds")
      .getByText(/Commit /)
      .waitFor();
    await card("Pause between rounds")
      .getByText("Pickup rules.md", { exact: true })
      .click();
    await p
      .locator("dialog.mediaDialog")
      .getByText(/Leave space for two chefs/)
      .waitFor();
    await p.keyboard.press("Escape");
    await tasks();
    await btn("Board");
    assert.equal(await p.locator(".boardItem").count(), 2);
    await p.locator(".branchrow").first().click();
    await p.locator(".treeNav").waitFor();
    p = await restart();
    await tasks();
    await btn("Suggestion pool");
    await card("Pause between rounds")
      .getByText("Pickup rules.md", { exact: true })
      .waitFor();
    assert.equal(await p.locator(".proposal").count(), 1);
    await card("Pause between rounds").getByText("Review & combine").click();
    await btn("Evidence only");
    await p.getByText(/^Project docs \(/).click();
    assert(
      await p
        .getByRole("checkbox", { name: "Document / Pickup rules" })
        .isDisabled(),
    );
    assert(await p.getByRole("button", { name: "Add evidence" }).isDisabled());
    await btn("Cancel");
    console.log(
      "Investigation, concepts, refinement, promotion, dismissal, restart and clean Git state passed",
    );
  },
);
