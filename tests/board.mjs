import { exerciseBoard, footer } from "./board-checks.mjs";
import { desktop, moreTools } from "./harness.mjs";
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
  assert.equal(await p.locator(".shell.fileOver").count(), 0);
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
  const rect = await feed.boundingBox();
  const data = {
    items: [],
    files: [join(repo, "card-asd.gd")],
    dragOperationsMask: 1,
  };
  for (const type of ["dragEnter", "dragOver", "drop"])
    await cdp.send("Input.dispatchDragEvent", {
      type,
      x: Math.floor(rect.x + 15),
      y: Math.floor(rect.y + 15),
      data,
    });
  assert.equal(await chips.count(), 2);
  assert.ok(p.url().includes("tauri.localhost"));
  await feed.dispatchEvent("drop", { dataTransfer: drag });
  assert.equal(await chips.count(), 2);
  for (let i = 0; i < 2; i++) {
    await chat.dispatchEvent("dragover", { dataTransfer: drag });
    await chat.dispatchEvent("drop", { dataTransfer: drag });
    assert.equal(await hover.count(), 0);
    assert.equal(await chips.count(), 3);
  }
  await drag.dispose();
  await p.locator(".tabPair").first().hover();
  await title("Close chat");
  await p.locator("dialog[open] footer").waitFor();
  await snap("board-close");
  await footer(p);
  await btn("Cancel");
  await moreTools(p);
  await p.locator("aside").getByText("Tasks").first().click();
  await exerciseBoard({ p, btn, label, title, snap });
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
