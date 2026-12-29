import { servingCounter } from "./test-model.mjs";
import { sound } from "./test-sound.mjs";
import { desktop } from "./harness.mjs";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
import { setTimeout as delay } from "node:timers/promises";

const tmp = mkdtempSync(join(tmpdir(), "shed-team-")),
  origin = join(tmp, "origin.git"),
  key = randomUUID();
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("SHED_")),
);
const server = spawn(resolve("out/shed-sync.exe"), [], {
  cwd: tmp,
  windowsHide: true,
  env: { ...env, SHED_OWNER_KEY: key, SHED_PORT: "0", SHED_DATA: tmp },
});
try {
  const [line] = await once(server.stdout, "data");
  const url = line.toString().trim().split(" at ")[1];
  const connect = async ({ p, btn, label }, nickname, invite) => {
    await btn("Settings");
    await btn("Team sync");
    await label("Server address").fill(url);
    const method = invite ? "Invitation code" : "API key";
    await btn(method);
    await label(method).fill(invite || key);
    await label("Nickname").fill(nickname);
    if (!invite) {
      await p.getByLabel("Share my cursor").check();
      await p.getByLabel(/Show teammates my unsent/).check();
      const filenames = p.getByLabel(/Share changed filenames/);
      assert(!(await filenames.isChecked()));
      await filenames.check();
    }
    await p.getByLabel(/I trust this server/).check();
    if (!invite) {
      await btn("Choose project");
      await label("Project name").fill("Kitchen");
      await btn("Create and connect");
    } else await btn("Connect");
    await p
      .locator("dialog")
      .getByText("Connected", { exact: true })
      .first()
      .waitFor();
  };
  execFileSync("git", ["init", "--bare", "-b", "main", origin]);
  let invitation, sha;
  await desktop("sender", async (a) => {
    const { p, git, title, btn, label } = a;
    git("remote", "add", "origin", origin);
    git("add", ".");
    git("commit", "-m", "Raise speed");
    git("push", "-u", "origin", "main");
    sha = git("rev-parse", "HEAD").trim();
    await title("Refresh");
    await label("Message").fill("Check the shared image @dish");
    await p.locator(".refMenu button").first().click();
    await p
      .locator(".composer input[type=file]")
      .first()
      .setInputFiles([sound(), servingCounter()]);
    await title("Send");
    await p
      .locator(".answer strong")
      .getByText("Image checked.", { exact: true })
      .or(p.locator(".answer strong").filter({ hasText: "Image checked." }))
      .first()
      .waitFor();
    await btn("Add choices to chat");
    assert.match(await label("Message").inputValue(), /Brightness = 1/);
    assert(
      !(await p
        .locator(".answer")
        .innerText()
        .then((s) => s.includes("SHED_CONTROLS"))),
    );
    await btn("Assets");
    await p.getByTitle("Collapse to side panel").waitFor();
    await btn("Document license");
    await p.locator("dialog textarea[name=body]").fill("Shared license note");
    await btn("Save record");
    await title("Close assets");
    await connect(a, "Alice");
    await p.getByText("Share local changes", { exact: false }).click();
    await p.getByLabel(/dish.png \(license/).check();
    await btn("Share selected");
    await label("Member label").fill("Playtester");
    await btn("Create invitation");
    invitation = await p.locator("dialog code:visible").last().innerText();
    await p.keyboard.press("Escape");
    const spot = p.locator(".feed .pinImage img").first();
    await spot.click();
    await label("New note").fill("Can the order counter stand out more?");
    const posting = p.waitForRequest(
      (r) =>
        r.method() === "POST" &&
        r.url().endsWith("/events") &&
        r.postData()?.includes("order counter"),
    );
    await btn("Add note");
    const request = await posting;
    const event = JSON.parse(request.postData());
    await label("Message").focus();
    const remote = await fetch(request.url(), {
      method: "POST",
      headers: { Authorization: "Bearer " + key },
      body: JSON.stringify({
        ...event,
        id: randomUUID(),
        nickname: "Sam",
        deviceId: "other-peer",
        payload: {
          ...event.payload,
          id: randomUUID(),
          parent: event.payload.id,
          pin: undefined,
          text: "Check this in daylight.",
          at: Date.now(),
        },
      }),
    });
    assert.equal(remote.ok, true);
    await p.getByText("Check this in daylight.").waitFor();
    assert(
      await label("Message").evaluate((el) => el === document.activeElement),
    );
    await btn("Mark done");
    await btn("Reopen");
    await title("Close notes");
    assert.equal(await p.locator(".composer .draftFile").count(), 0);
    await p.locator(".feed .mediaTabs").getByTitle("tray.wav").click();
    await p.locator(".feed audio").evaluate(async (el) => {
      if (!el.readyState)
        await new Promise((r) =>
          el.addEventListener("loadedmetadata", r, { once: true }),
        );
      el.currentTime = 1.25;
    });
    await btn("Note at playhead");
    await label("New note at 0:01.25").fill(
      "Can the tray sound fade out here?",
    );
    const timed = p.waitForRequest(
      (r) =>
        r.method() === "POST" &&
        r.url().endsWith("/events") &&
        r.postData()?.includes("tray sound fade out"),
    );
    await btn("Add note");
    const shared = JSON.parse((await timed).postData()).payload;
    assert.equal(shared.pin.time, 1.25);
    assert.equal(
      shared.text,
      "[tray.wav @ 0:01.25]\nCan the tray sound fade out here?",
    );
    await title("Close notes");
    await p.locator(".feed .mediaTabs").getByTitle("counter.glb").click();
    await p.locator(".feed .viewport canvas").click();
    await label("New note on Cup #3").fill("Widen the base of this cup.");
    await btn("Add note");
    await title("Close notes");
    await p.locator(".feed .mediaTabs").getByTitle("dish.png").click();
    const sent = [];
    p.on("request", (r) => {
      if (r.url().startsWith(url) && r.postDataBuffer())
        sent.push(r.postDataBuffer().toString());
    });
    await btn("New private chat");
    await p
      .locator(".chatVisibility")
      .getByText("Private chat", { exact: true })
      .waitFor();
    await label("Message").fill("Private typing");
    await delay(1750);
    await label("Message").fill("Queue fixture start");
    await title("Send");
    await p.getByText("Planning first pass.", { exact: true }).waitFor();
    await label("Message").fill("Queue fixture queued");
    await p
      .locator(".composer input[type=file]")
      .first()
      .setInputFiles([
        {
          name: "private-review.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Internal notes"),
        },
        {
          name: "dish.png",
          mimeType: "image/png",
          buffer: readFileSync(join(a.repo, "dish.png")),
        },
        { ...sound(), name: "unpublished-audio.wav" },
        { ...servingCounter(), name: "unpublished-model.glb" },
      ]);
    await label("Message").press("Enter");
    await p.locator(".messageQueue").getByText("private-review.txt").waitFor();
    await p
      .getByText(/Team sync shares workspace names/)
      .waitFor({ state: "hidden" });
    await a.snap("private-chat");
    writeFileSync(join(a.repo, "local-review.txt"), "Private edit");
    writeFileSync(join(a.tmp, "finish-project"), "done");
    await p
      .locator("article")
      .filter({ hasText: "Queued turn complete." })
      .waitFor();
    await p.locator(".feed .pinImage img").first().click();
    await label("New note").fill("Private pin");
    await btn("Add note");
    await title("Close notes");
    await p
      .locator(".feed .mediaTabs")
      .getByTitle("unpublished-audio.wav")
      .click();
    await p.waitForFunction(
      () => document.querySelector(".feed audio")?.readyState >= 1,
    );
    await p.locator(".feed audio").evaluate((el) => (el.currentTime = 0.5));
    await btn("Note at playhead");
    await label("New note at 0:00.50").fill("Private timed feedback");
    await btn("Add note");
    await label("Reply to note 1").fill("Personal sound reply");
    await p.locator(".photoForm button").click();
    await p.locator(".photoEntry").getByText("Attach to chat").click();
    await p.locator(".composer .draftFile").getByText("thread.md").waitFor();
    await title("Close notes");
    await p
      .locator(".feed .mediaTabs")
      .getByTitle("unpublished-model.glb")
      .click();
    await p.locator(".feed .viewport canvas").click();
    await label("New note on Cup #3").fill("Private model note");
    await btn("Add note");
    await label("Reply to note 1").fill("Private mesh reply");
    await p.locator(".photoForm button").click();
    await p.locator(".photoEntry").getByText("Attach to chat").click();
    await p
      .locator(".composer .draftFile")
      .getByText("unpublished-model.glb", { exact: false })
      .first()
      .waitFor();
    await title("Close notes");
    await p
      .locator(".feed article")
      .first()
      .getByTitle("Reply to message")
      .click();
    await p.getByPlaceholder("Add a private note").fill("Private reply");
    await p
      .locator(".discussionPane")
      .getByRole("button", { name: "Reply", exact: true })
      .click();
    await p.locator(".threadMsg").getByText("Private reply").waitFor();
    await title("Close thread");
    await p.locator("aside").getByText("Team work").first().click();
    await p.locator(".oldRevisions > summary").click();
    assert(
      await p
        .getByRole("button", { name: "Share pushed revision" })
        .isDisabled(),
    );
    await btn("Revision notes");
    assert(await p.getByRole("button", { name: "Share handoff" }).isDisabled());
    await p.keyboard.press("Escape");
    if (await p.locator("dialog[open]").count())
      await p.keyboard.press("Escape");
    await delay(900);
    const presence = sent.filter((s) => s.includes('"branch":"main"'));
    assert(presence.length > 0, "private presence was not observed");
    assert(!presence.some((s) => /"(thread|files|typing|x|y)":/.test(s)));
    await p.locator(".tabPair").last().locator("button[aria-pressed]").click();
    await p
      .locator(".chatVisibility")
      .getByText("Team chat", { exact: true })
      .waitFor();
    await delay(1050);
    assert(!sent.some((s) => s.includes("local-review.txt")));
    await a.snap("team-chat");
    await p.locator("aside").getByText("Tasks").first().click();
    await btn("New task");
    await label("Title").fill("Test a shared revision");
    await btn("Save");
    await p.locator("aside").getByText("Team work").first().click();
    await p.locator(".oldRevisions > summary").click();
    await btn("Revision notes");
    await label("Handoff note").fill("Test the kitchen with two controllers.");
    await btn("Share handoff");
    await delay(1800);
    assert.doesNotMatch(
      sent.join(" "),
      /Internal notes|Queue fixture|inspect serving counts|Private typing|private-review|Private reply|Private pin|Private timed feedback|Personal sound reply|unpublished-audio.wav|unpublished-model.glb|Private mesh reply|Private model note|Planning first pass|Queued turn complete/,
    );
    assert(sent.some((s) => s.includes("Image checked.")));
  });
  await desktop("receiver", async (a) => {
    const { p, git, btn, title, snap } = a;
    git("remote", "add", "origin", origin);
    await title("Refresh");
    await connect(a, "Bob", invitation);
    await p.keyboard.press("Escape");
    assert.equal(
      await p.locator(".tabPair").filter({ hasText: "Queue fixture" }).count(),
      0,
    );
    await btn("Assets");
    await p.getByTitle("Collapse to side panel").waitFor();
    await p.getByText("Shared license note", { exact: true }).waitFor();
    await title("Close assets");
    await p.locator("aside").getByText("Tasks").first().click();
    await p.getByText("Test a shared revision").waitFor();
    await p.locator("aside").getByText("Team work").first().click();
    await p.locator(".oldRevisions > summary").click();
    await p
      .getByText("Test the kitchen with two controllers.", { exact: true })
      .waitFor();
    const share = p
      .locator("dialog button")
      .filter({ hasText: sha.slice(0, 8) })
      .first();
    await share.click();
    await btn("Cancel");
    assert(!git("branch", "--list", "main-review").trim());
    await share.click();
    await btn("Continue");
    await p.getByText("This revision differs", { exact: false }).waitFor();
    await btn("Continue");
    await p.locator(".top strong").getByText("main-review").first().waitFor();
    assert.equal(git("rev-parse", "main-review").trim(), sha);
    assert.match(git("diff"), /speed = 10/);
    await p
      .locator(".answer strong")
      .filter({ hasText: "Image checked." })
      .waitFor();
    await p
      .locator(".feed article img")
      .first()
      .evaluate((el) => el.decode());
    await btn("Add choices to chat");
    assert.match(await a.label("Message").inputValue(), /Brightness = 1/);
    await snap("offline-handoff");
    const count = await p.locator(".feed article").count();
    await p.locator(".feed .photoMarker").first().click();
    await p.getByText("Can the order counter stand out more?").waitFor();
    await a.label("Reply to note 1").fill("I would increase the contrast.");
    await p.locator(".photoForm button").click();
    await p.getByText("I would increase the contrast.").waitFor();
    await snap("playtest-notes");
    assert.equal(await p.locator(".composer .draftFile").count(), 0);
    await p.locator(".photoEntry").getByText("Attach to chat").click();
    await p.locator(".composer .draftFile").getByText("thread.md").waitFor();
    assert.equal(await p.locator(".feed article").count(), count);
    await title("Close notes");
    await btn("1 note / tray.wav");
    await p
      .locator(".photoEntry")
      .getByText("Can the tray sound fade out here?")
      .waitFor();
    await p.waitForFunction(
      () =>
        Math.abs(document.querySelector(".feed audio")?.currentTime - 1.25) <
        0.01,
    );
    await a.label("Reply to note 1").fill("A faster fade would help.");
    await p.locator(".photoForm button").click();
    await p.getByText("A faster fade would help.").waitFor();
    await btn("Mark done");
    await btn("Reopen");
    await title("Close notes");
    assert.equal(await p.locator(".feed article").count(), count);
    await btn("1 note / counter.glb");
    await p
      .locator(".photoEntry")
      .getByText("Widen the base of this cup.")
      .waitFor();
    await p
      .locator(".feed .selectedObject")
      .filter({ hasText: "Cup #3" })
      .waitFor();
    await a
      .label("Reply to note 1")
      .fill("Agreed. Keep the second cup as it is.");
    await p.locator(".photoForm button").click();
    await p.getByText("Agreed. Keep the second cup as it is.").waitFor();
    await p.locator(".feed").evaluate((el) => (el.scrollTop = 0));
    await snap("model-peer");
    await btn("Mark done");
    await btn("Reopen");
    await title("Close notes");
    assert.equal(await p.locator(".feed article").count(), count);
    await btn("Project actions");
    await p.getByRole("button", { name: "More actions" }).click();
    await p.locator("dialog").getByText("Playtest").first().waitFor();
    console.log("Offline desktop handoff passed");
  });
} finally {
  if (server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  rmSync(tmp, { recursive: true, force: true, maxRetries: 10 });
}
