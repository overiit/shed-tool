import { desktop } from "./harness.mjs";
import { strict as assert } from "node:assert";
import { join } from "node:path";

await desktop("board", async ({ p, label, title, btn, repo, snap }) => {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 940,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await p.locator(".shell aside").first().waitFor();
  const footer = async () => {
    const bounds = await p.locator("dialog[open] footer").evaluate((f) => {
      const dialog = f.closest("dialog").getBoundingClientRect();
      const bar = f.getBoundingClientRect();
      return [
        bar.left - dialog.left,
        dialog.right - bar.right,
        dialog.bottom - bar.bottom,
      ];
    });
    assert(
      bounds.every((gap) => Math.abs(gap) <= 2),
      JSON.stringify(bounds),
    );
  };
  const chat = label("Message");
  const chips = p.locator(".composer .draftFile");
  const drag = await p.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["example"], "drag.txt"));
    return data;
  });
  const nav = p.locator(".shell aside").first();
  const hover = p.locator(".fileOver");
  await nav.dispatchEvent("dragover", { dataTransfer: drag });
  assert.equal(await p.locator(".shell.fileOver").count(), 1);
  await snap("board-drop");
  await nav.dispatchEvent("dragleave", { dataTransfer: drag });
  assert.equal(await hover.count(), 0);
  await nav.dispatchEvent("dragover", { dataTransfer: drag });
  await chat.dispatchEvent("dragover", { dataTransfer: drag });
  assert.equal(await hover.count(), 1);
  assert.equal(await p.locator(".composer.fileOver").count(), 1);
  await chat.dispatchEvent("dragend", { dataTransfer: drag });
  assert.equal(await hover.count(), 0);
  await chat.fill("@card.gd");
  await p.locator(".refMenu button").first().click();
  await chat.fill("@card.gd");
  await p.locator(".refMenu button").first().click();
  assert.equal(await chips.count(), 1);
  await chips
    .first()
    .locator("button")
    .first()
    .dragTo(p.locator(".composer textarea"));
  assert.equal(await chips.count(), 1);
  const local = p.locator(".composer input[type=file]").first();
  await p.evaluate(() => {
    const create = URL.createObjectURL;
    window.dishUrls = [];
    URL.createObjectURL = (file) => {
      const url = create.call(URL, file);
      if (file.name === "dish.png") window.dishUrls.push(url);
      return url;
    };
  });
  for (let i = 0; i < 2; i++) await local.setInputFiles(join(repo, "dish.png"));
  assert.equal(await chips.count(), 2);
  assert.equal(await p.evaluate(() => window.dishUrls.length), 1);
  await chips.last().locator("button").first().dragTo(chat);
  assert.equal(
    await p.evaluate(async () => (await fetch(window.dishUrls[0])).ok),
    true,
  );
  const feed = p.locator(".feed");
  for (let i = 0; i < 2; i++) {
    await feed.dispatchEvent("dragover", { dataTransfer: drag });
    await feed.dispatchEvent("drop", { dataTransfer: drag });
    assert.equal(await hover.count(), 0);
    assert.equal(await chips.count(), 3);
  }
  await drag.dispose();
  await p.locator(".tabPair").first().hover();
  await title("Close chat");
  await p.locator("dialog[open] footer").waitFor();
  await snap("board-close");
  await footer();
  await btn("Cancel");
  await p.locator("aside").getByText("Tasks").first().click();
  await p.getByText("Create your first task", { exact: true }).waitFor();
  assert.equal(await p.getByText("Capture", { exact: true }).count(), 0);
  await snap("board-empty");
  const create = async (task, stage, details = "") => {
    if (!stage) await btn("Create your first task");
    else await title("Add to " + stage);
    await label("Title").fill(task);
    if (details) {
      await label("Description").click();
      await p.keyboard.type(details);
    }
    await footer();
    await btn("Save");
    await p.locator("dialog[open]").waitFor({ state: "detached" });
    await p.getByRole("button", { name: task, exact: true }).waitFor();
  };
  await create(
    "Review table lighting",
    null,
    "Look for hard shadows under the tables.",
  );
  await create(
    "Add oven timer",
    "To do",
    "Try a softer bell near the end of each round.",
  );
  await create("Playtest the dinner rush", "In progress");
  await create("Fix empty orders", "Done");
  const card = p.getByRole("button", {
    name: "Review table lighting",
    exact: true,
  });
  await card.press("Shift+ArrowRight");
  await p
    .locator(".taskBoard section[data-stage='1']")
    .getByText("Review table lighting")
    .waitFor();
  await card.dragTo(
    p.locator(".taskBoard section[data-stage='2'] .laneCreate"),
  );
  await p
    .locator(".taskBoard section[data-stage='2']")
    .getByText("Review table lighting")
    .waitFor();
  await snap("board-filled");
  await btn("List");
  await p.locator(".listBoard").waitFor();
  await snap("board-list");
  await title("Task actions for Add oven timer");
  await btn("Move to Done");
  await p
    .locator(".taskBoard section[data-stage='3']")
    .getByText("Add oven timer")
    .waitFor();
  await label("Find a task").fill("stage:review");
  assert.equal(await p.locator(".boardItem").count(), 1);
  await card.press("Shift+ArrowLeft");
  await p.locator('[aria-label="Find a task"]:focus').waitFor();
  await label("Find a task").fill("stage:done");
  await p
    .getByRole("button", { name: "Add oven timer", exact: true })
    .press("Shift+ArrowLeft");
  await p.locator('.boardItem[aria-label="Fix empty orders"]:focus').waitFor();
  await label("Find a task").fill("no-such-task");
  await p.getByText("No matching tasks").waitFor();
  await title("Clear search");
  await btn("Project docs");
  await btn("Create your first document");
  await label("Title").fill("Cooking rules");
  await btn("Save");
  await p.locator(".docsGrid h1").waitFor();
  await p.locator("aside").getByText("Tasks").first().click();
  await p.locator(".listBoard").waitFor();
  console.log(
    "Board, list, keyboard moves, drag, footer alignment and file deduplication passed",
  );
});
