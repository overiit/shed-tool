import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { desktop, moreTools } from "./harness.mjs";
await desktop("desktop", async ({ p, btn, title, label, snap, git, repo }) => {
  const keepDraft = async () => {
    await p.getByText("Discard unsaved changes?", { exact: false }).waitFor();
    await btn("Cancel");
  };
  await snap("chat");
  await label("Message").fill("Look at @card.gd");
  await p.locator(".refMenu button").first().click();
  assert.match(await label("Message").inputValue(), /card-asd.gd/);
  await btn("Assets");
  const assetSearch = p.getByPlaceholder("Search files, tag:", {
    exact: false,
  });
  await assetSearch.fill("dish");
  await title("Collapse to side panel");
  assert.equal(await assetSearch.inputValue(), "dish");
  await title("Expand to full page");
  assert.equal(await assetSearch.inputValue(), "dish");
  await p.getByText("Used by (1)").first().waitFor();
  await snap("assets");
  await btn("Document license");
  await p.locator("dialog textarea[name=body]").fill("Test license / fixture");
  await p.keyboard.press("Escape");
  await keepDraft();
  assert.equal(
    await p.locator("dialog textarea[name=body]").inputValue(),
    "Test license / fixture",
  );
  await btn("Save record");
  await p.getByText("Test license / fixture", { exact: true }).waitFor();
  await btn("Compare versions");
  await snap("compare");
  await p.keyboard.press("Escape");
  await title("Close assets");
  await btn("Commit");
  await label("Commit message").fill("Change speed");
  await snap("commit");
  await p.locator("dialog button.primary").last().click();
  await delay(1300);
  assert.equal(git("log", "-1", "--format=%s").trim(), "Change speed");
  await moreTools(p);
  await btn("New workspace");
  await label("Workspace prompt").fill("Lighting pass");
  await btn("Create empty workspace");
  await p.locator(".top strong").getByText("lighting-pass").first().waitFor();
  await snap("branch");
  await title("Back");
  await p.locator(".top strong").getByText("main").first().waitFor();
  await title("Forward");
  await p.locator(".top strong").getByText("lighting-pass").first().waitFor();
  await p.locator("aside").getByText("Tasks").first().click();
  await btn("New task");
  await label("Title").fill("Review counter lighting");
  const field = await label("Title").boundingBox();
  await p.mouse.move(field.x + 30, field.y + 10);
  await p.mouse.down();
  await p.mouse.move(2, 2, { steps: 5 });
  await p.mouse.up();
  assert.equal(await p.locator("dialog[open]").count(), 1);
  await p.mouse.click(2, 2);
  await keepDraft();
  assert.equal(await label("Title").inputValue(), "Review counter lighting");
  await btn("Save");
  await snap("tasks");
  await p.locator(".boardItem").first().click();
  await btn("Remove task");
  await btn("Continue");
  await p.locator(".boardItem").waitFor({ state: "detached" });
  await btn("Settings");
  await btn("Archived items");
  await label("Search archive").fill("counter");
  await snap("archive");
  await btn("Restore");
  await p.keyboard.press("Escape");
  await p.locator(".boardItem").first().waitFor();
  await p.locator(".boardItem").first().click();
  await label("Title").fill("Review counter lighting now");
  await label("Description").click();
  await p.keyboard.type("Check shadows");
  await btn("Start in new workspace");
  assert.equal(await label("Workspace prompt").inputValue(), "");
  await p
    .locator(".draftFile")
    .filter({ hasText: "Review counter lighting now" })
    .click();
  await p
    .locator(".promptSnapshot")
    .getByText(/Check shadows/)
    .or(p.locator(".promptSnapshot").filter({ hasText: "Check shadows" }))
    .first()
    .waitFor();
  await p.keyboard.press("Escape");
  await p.keyboard.press("Alt+ArrowLeft");
  await p
    .locator(".boardItem")
    .getByText("Review counter lighting now")
    .waitFor();
  await btn("Project docs");
  await btn("New doc");
  await label("Title").fill("Discard this draft");
  await p.locator("dialog button[title=Close]").click();
  await btn("Continue");
  await p.locator("dialog[open]").waitFor({ state: "detached" });
  await btn("New doc");
  assert.equal(await label("Title").inputValue(), "");
  await label("Title").fill("Kitchen");
  await label("Description").click();
  await title("Insert table");
  await title("Add row");
  await title("Add column");
  await btn("Delete table");
  await label("Description").click();
  await p.keyboard.type("/table");
  await p.keyboard.press("Enter");
  await p.locator(".tiptap table").waitFor();
  await p.keyboard.type("Timing");
  await btn("Save");
  await snap("docs");
  await p.keyboard.press("Control+p");
  await p.getByPlaceholder("Search pages", { exact: false }).fill("counter");
  await title("Save search");
  await snap("search");
  await p.keyboard.press("Escape");
  await p.locator("aside .branchrow").getByText("Lighting pass").click();
  await p.locator(".composer textarea").evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(
      new File(["sample data"], "record.txt", { type: "text/plain" }),
    );
    el.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, clipboardData: data }),
    );
  });
  await p.locator(".composer .draftFile").getByText("record.txt").waitFor();
  await delay(500);
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.draftWrites = [];
    IDBObjectStore.prototype.put = function (value, key) {
      window.draftWrites.push(key);
      return put.call(this, value, key);
    };
  });
  await label("Message").fill("Unsent draft");
  await delay(500);
  const writes = await p.evaluate(() => window.draftWrites);
  assert(writes.some((key) => String(key).startsWith("project:")));
  assert(!writes.some((key) => /^\["(file|message)"/.test(key)));
  await p.reload();
  await p.locator(".treeNav").waitFor();
  assert.equal(await label("Message").inputValue(), "Unsent draft");
  await p.locator(".composer .draftFile").getByText("record.txt").waitFor();
  await title("Terminal");
  await delay(1500);
  await p.keyboard.type(
    "echo SHEDOK0123456789abcdefghijklmnopqrstuvwxyz>ordered.txt",
  );
  await p.keyboard.press("Enter");
  await delay(700);
  assert.equal(
    readFileSync(join(repo + "-lighting-pass", "ordered.txt"), "utf8")
      .replaceAll("\0", "")
      .trim(),
    "SHEDOK0123456789abcdefghijklmnopqrstuvwxyz",
  );
  await snap("terminal");
  assert.match(await p.locator(".xterm-rows").innerText(), /SHEDOK/);
  writeFileSync(
    join(repo + "-lighting-pass", "tint.cmd"),
    "@echo \x1b[31mCOLORPROBE\x1b[0m\r\n",
  );
  await title("New terminal");
  await delay(1200);
  await p.keyboard.type("tint.cmd");
  await p.keyboard.press("Enter");
  await p
    .locator(".xterm-rows:visible")
    .getByText("COLORPROBE", { exact: true })
    .first()
    .waitFor({ timeout: 5000 });
  assert.equal(
    await p
      .locator(".xterm-rows:visible")
      .getByText("COLORPROBE", { exact: true })
      .first()
      .evaluate((el) => getComputedStyle(el).color),
    "rgb(242, 140, 133)",
  );
  await btn("Hide");
  await title("Terminal");
  assert.match(
    await p.locator(".xterm-rows:visible").innerText(),
    /COLORPROBE/,
  );
  await p.getByRole("tab", { name: "Shell 1" }).click();
  assert.match(await p.locator(".xterm-rows:visible").innerText(), /SHEDOK/);
  await snap("terminal-tabs");
  await p.getByRole("tab", { name: "Shell 2" }).click({ button: "middle" });
  assert.equal(await p.getByRole("tab", { name: /Shell/ }).count(), 1);
  await btn("Settings");
  await btn("Design system");
  await snap("design");
  await btn("Sample attachment");
  await btn("Open sample dialog");
  await p
    .getByRole("dialog", { name: "Review work" })
    .getByRole("button", { name: "Done" })
    .click();
  await p.keyboard.press("Escape");
  const session = await p.context().newCDPSession(p);
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: 440,
    height: 740,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await delay(500);
  await snap("compact");
  await title("Show sidebar");
  await moreTools(p);
  await p.locator("aside").getByText("Tasks").first().click();
  await title("Show sidebar");
  await snap("compact-nav");
  console.log("Desktop smoke passed");
});
