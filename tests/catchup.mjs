import { desktop } from "./harness.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "activity-"));
const key = randomUUID();
const server = spawn(
  resolve(process.platform === "win32" ? "out/shed-sync.exe" : "out/shed-sync"),
  [],
  {
    cwd: root,
    windowsHide: true,
    env: {
      ...process.env,
      SHED_OWNER_KEY: key,
      SHED_DATA: root,
      SHED_PORT: "0",
    },
  },
);
try {
  const [line] = await Promise.race([
    once(server.stdout, "data", { signal: AbortSignal.timeout(15000) }),
    once(server, "exit").then(() => {
      throw Error("Fixture server did not start.");
    }),
  ]);
  const url = line.toString().trim().split(" at ")[1];
  async function post(path, body, token = key) {
    const res = await fetch(new URL("v1/" + path, url), {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
    assert.ok(res.ok, await res.clone().text());
    return res.json();
  }
  const member = await post("keys", { label: "Studio" });
  const repo = "https://example.org/studio/kitchen.git";
  const project = await post("projects", { name: "Kitchen", repo });
  const update = (kind, payload, thread) =>
    post(
      "projects/" + project.id + "/events",
      {
        id: randomUUID(),
        deviceId: "second-machine",
        nickname: "Mia",
        branch: "menu",
        kind,
        thread,
        payload,
      },
      member.key,
    );
  const entry = (id, title, type = "task", stage) =>
    update("entry", {
      id,
      title,
      type,
      stage,
      body: "Never include this body in a digest",
      updated: Date.now(),
      files: [],
    });
  await entry("old", "First sync");
  await desktop(
    "catchup",
    async ({ p, label, title, btn, git, restart, snap }) => {
      git("remote", "add", "origin", repo);
      await title("Server projects");
      await label("Server address").fill(url);
      await btn("API key");
      await label("API key").fill(key);
      await label("Nickname").fill("Ben");
      await btn("Connect server");
      await p
        .locator(".serverProject")
        .filter({ hasText: "Link project" })
        .click();
      await btn("Link and open");
      await p.locator("dialog[open]").waitFor({ state: "hidden" });
      await label("Message").fill("Unsent private draft");
      const activity = async (page) =>
        page.locator(".teamView nav").getByText("Activity").click();
      const team = async (page) => {
        await page.locator("aside").getByText("Team work").first().click();
        await activity(page);
      };
      const saved = (page, fresh) =>
        page.waitForFunction(async (count) => {
          const key = "project:" + localStorage.getItem("last");
          const open = indexedDB.open("keyval-store");
          const db = await new Promise((ok, fail) => {
            open.onsuccess = () => ok(open.result);
            open.onerror = fail;
          });
          const record = db
            .transaction("keyval")
            .objectStore("keyval")
            .get(key);
          const activity = await new Promise((ok, fail) => {
            record.onsuccess = () => ok(record.result?.activity);
            record.onerror = fail;
          });
          db.close();
          return (
            activity?.ready &&
            activity.rows.filter((row) => !row.read && row.seq > activity.seen)
              .length === count
          );
        }, fresh);
      await p.locator(".navscroll").getByText("Tasks").first().click();
      await p.locator(".taskCard").filter({ hasText: "First sync" }).waitFor();
      await btn("New task");
      await label("Title").fill("My own update");
      await btn("Save");
      await saved(p, 0);
      await team(p);
      assert.equal(await p.locator(".catchList button").count(), 0);
      await p.keyboard.press("Escape");
      const list = [{ branch: "menu", title: "Restaurant menu" }];
      await update("workspaces", list);
      await update("workspaces", list);
      await entry("docs", "Lunch service rules", "doc");
      const chat = {
        id: "agent",
        title: "Kitchen lighting",
        text: "Private payload detail",
        events: [],
        role: "assistant",
        files: [],
      };
      await update("message", { ...chat, state: "working" }, "lighting");
      await update("message", { ...chat, state: "done" }, "lighting");
      await update(
        "entry",
        {
          type: "handoff",
          id: "rev",
          title: "Playtest build",
          body: "a1b2c3d4".repeat(5),
          handoffNote: "Check the music",
          updated: Date.now(),
          branch: "menu",
          thread: "lighting",
          files: [],
        },
        "lighting",
      );
      await entry("issue", "Old title");
      await entry("issue", "Test the service bell", "task", "In progress");
      await p.locator(".freshCount").filter({ hasText: "5 new" }).waitFor();
      await saved(p, 5);
      const page = await restart();
      await team(page);
      const rows = page.locator(".catchList button");
      await rows.first().waitFor();
      assert.equal(await rows.count(), 5);
      await snap("team-activity");
      await activity(page);
      await rows.filter({ hasText: "Playtest build" }).click();
      await page
        .locator(".oldRevisions")
        .getByText("Check the music")
        .waitFor();
      await activity(page);
      await rows.filter({ hasText: "Restaurant menu" }).click();
      await page
        .locator("[data-team-branch=menu][aria-pressed=true]")
        .waitFor();
      await activity(page);
      await rows.filter({ hasText: "Kitchen lighting" }).click();
      await page
        .locator(".teamPreview")
        .getByText("Private payload detail")
        .waitFor();
      await page.locator(".freshCount").filter({ hasText: "2 new" }).waitFor();
      await activity(page);
      await rows.filter({ hasText: "Test the service bell" }).click();
      await label("Title").waitFor();
      assert.equal(await label("Title").inputValue(), "Test the service bell");
      await page.keyboard.press("Escape");
      await team(page);
      await activity(page);
      await rows.filter({ hasText: "Lunch service rules" }).click();
      await page
        .locator(".docsGrid h1")
        .getByText("Lunch service rules")
        .waitFor();
      await team(page);
      await btn("Draft activity summary request");
      await label("Message").waitFor();
      const prompt = await label("Message").inputValue();
      assert.ok(prompt.includes("Kitchen lighting"));
      assert.doesNotMatch(
        prompt,
        /Private payload|Unsent private|Never include|My own update|First sync|Old title/,
      );
      await team(page);
      await entry("extra", "Review ingredients");
      await page.locator(".freshCount").filter({ hasText: "1 new" }).waitFor();
      await saved(page,1);
      await btn("Mark all as seen");
      await page.locator(".freshCount").waitFor({ state: "hidden" });
      await saved(page, 0);
      const back = await restart();
      await team(back);
      await back
        .getByText("Recent team updates", { exact: false })
        .first()
        .waitFor();
      assert.equal(await back.locator(".freshCount").count(), 0);
      console.log(
        "Team updates, navigation, summary privacy and replay passed",
      );
    },
  );
} finally {
  if (server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
}
