import { desktop } from "./harness.mjs";
import assert from "node:assert/strict";

await desktop("board-density", async ({ p, btn, title, snap, restart }) => {
  await btn("Project docs");
  await p.locator(".navscroll").getByText("Tasks").first().click();
  await btn("Create your first task");
  await p.getByLabel("Title", { exact: true }).fill("Seed");
  await btn("Save");
  await p.locator(".boardItem").waitFor();
  await p.locator("aside").getByText("Main workspace").first().click();
  await p.locator(".treeNav").waitFor();
  await p.waitForFunction(async () => {
    const db = await new Promise((ok) => {
      const req = indexedDB.open("keyval-store");
      req.onsuccess = () => ok(req.result);
    });
    const tx = db.transaction("keyval", "readwrite");
    const store = tx.objectStore("keyval");
    const ref = JSON.parse(localStorage.getItem("projects"))[0];
    const key = "project:" + (ref.id || ref);
    const project = await new Promise((ok) => {
      const req = store.get(key);
      req.onsuccess = () => ok(req.result);
    });
    if (!project?.entries.some((e) => e.title === "Seed")) {
      db.close();
      return false;
    }
    const titles = [
      "Balance dinner rush",
      "Polish steam animation",
      "Check table shadows",
      "Tweak ticket sounds",
      "Fix missing order",
      "Playtest controller",
      "Improve menu layout",
      "Add garnish station",
      "Retest save points",
      "Tidy ingredient names",
      "Refine chopping rhythm",
      "Fix dish highlights",
    ];
    project.place = undefined;
    project.entries = Array.from({ length: 240 }, (_, i) => ({
      id: "card" + i,
      title:
        titles[i % titles.length] + (i >= titles.length ? " #" + (i + 1) : ""),
      body: [
        "Check difficulty for the second day.",
        "Review contrast against the wood counter.",
        "",
        "",
      ][i % 4],
      updated: Date.now() - i * 60000,
      stage: ["To do", "In progress", "Review", "Done"][i % 4],
      type: "task",
      attachments: [],
      creator: i % 2 ? "Noah" : "Sam",
      branch: i % 4 === 0 ? undefined : i % 2 ? "main" : "lighting",
      thread: i % 2 ? project.chats[0].id : undefined,
    }));
    store.put(project, key);
    await new Promise((ok) => (tx.oncomplete = ok));
    db.close();
    return true;
  });
  p = await restart();
  await p.locator(".navscroll").getByText("Tasks").first().click();
  await p.locator(".boardItem").first().waitFor();
  assert.equal(await p.locator(".boardItem").count(), 240);
  const cdp = await p.context().newCDPSession(p);
  const size = (width, height) =>
    cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  await size(1440, 940);
  assert.equal(
    await p.locator('.taskCard .boardItem[tabindex="0"]').count(),
    4,
  );
  assert((await p.locator('.taskCard > button[tabindex="0"]').count()) <= 12);
  await snap("board-busy");
  const task = p.locator(".boardItem").first();
  await task.press("ArrowRight");
  await p.locator("[data-task=card1]:focus").waitFor();
  await p.keyboard.press("ArrowDown");
  await p.locator("[data-task=card5]:focus").waitFor();
  await p.keyboard.press("End");
  await p.locator("[data-task=card237]:focus").waitFor();
  await p.keyboard.press("Home");
  await p.locator("[data-task=card1]:focus").waitFor();
  await p.keyboard.press("Shift+F10");
  await p.locator(".shedPop button:focus").waitFor();
  await p.keyboard.press("Escape");
  await p.locator("[data-task=card1]:focus").waitFor();
  await p.keyboard.down("Shift");
  await p.keyboard.down("ArrowRight");
  await p.locator("section[data-stage='2'] [data-task=card1]:focus").waitFor();
  await p.keyboard.down("ArrowRight");
  await p.keyboard.up("ArrowRight");
  await p.keyboard.up("Shift");
  await p
    .locator("section[data-stage='2'] [data-task=card1]:focus")
    .press("Shift+ArrowLeft");
  await p.locator("section[data-stage='1'] [data-task=card1]:focus").waitFor();
  await title("Compact tasks");
  await snap("board-dense");
  await size(580, 790);
  await title("Jump to stage");
  await p.locator(".shedPop:popover-open button").last().click();
  await p.locator("[data-task=card3]:focus").waitFor();
  await snap("board-narrow");
  const fits = () =>
    p
      .locator(".catalog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  assert(await fits());
  await title("Filter tasks by workspace");
  await p
    .locator(".shedPop:popover-open button")
    .filter({ hasText: "main" })
    .click();
  assert.equal(await p.locator(".boardItem").count(), 120);
  await btn("List");
  await p.locator(".listBoard").waitFor();
  await snap("board-narrow-list");
  assert(await fits());
  await size(390, 790);
  await snap("board-phone");
  assert(await fits());
  await btn("New task");
  await p.getByLabel("Title", { exact: true }).fill("Add ambient lighting");
  await btn("Save");
  await p.locator('.boardItem[aria-label="Add ambient lighting"]').waitFor();
  await p.locator(".taskContinue").first().click();
  await p.locator(".composer textarea").waitFor();
  await p.locator(".taskBoard").waitFor({ state: "detached" });
  const strip = p.locator(".linkedTasks");
  assert.equal(await strip.locator(".taskJump").count(), 120);
  assert(
    await strip.evaluate(
      (el) => el.offsetHeight <= 60 && el.scrollWidth > el.clientWidth,
    ),
  );
  console.log(
    "240 tasks, stage navigation, keyboard, density, workspace filtering and linked chat passed",
  );
});
