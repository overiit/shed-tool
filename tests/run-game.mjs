import { desktop } from "./harness.mjs";
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

await desktop("run-game", async ({ p, btn, title, label, repo, tmp, snap }) => {
  assert.equal(await p.locator("dialog[open]").count(), 0);
  assert.equal(await p.locator(".projectTools[open]").count(), 0);
  await snap("game-workspace");
  unlinkSync(join(repo, "project.godot"));
  await title("Refresh");
  await label("Message").fill("@card.gd");
  await p.locator(".refMenu button").first().click();
  const files = p.locator(".composer .draftFile");
  await files.first().waitFor();
  await label("Message").fill("Paint a moonlit garden");
  await btn("Concept art");
  const draft = await label("Message").inputValue();
  assert.match(draft, /Concept art brief: Paint a moonlit garden/);
  const run = p.getByRole("button", { name: "Run game", exact: true });
  await title("Read-only review");
  assert.ok(await run.isDisabled());
  await title("Read-only review");
  await btn("Assets");
  copyFileSync("docs/images/files.png", join(tmp, "scene.png"));
  for (const [source, name] of [
    ["anullsrc=r=44100:cl=mono", "room.wav"],
    ["testsrc2=size=320x240:rate=15", "clip.webm"],
  ]) {
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      source,
      "-t",
      "2",
      join(tmp, name),
    ]);
  }
  await run.click();
  await p
    .getByText("Kitchen geometry inspected.", { exact: true })
    .first()
    .waitFor();
  const prompt = readFileSync(join(tmp, "input-1"), "utf8");
  assert.match(prompt, /Launch the latest build of the game/);
  assert.match(prompt, /capture-godot[.]ps1/);
  assert.doesNotMatch(prompt, /moonlit garden/);
  assert.equal(await label("Message").inputValue(), draft);
  assert.equal(await files.count(), 1);
  await label("Message").fill("");
  await files.locator("button[title^='Remove']").first().click();
  const reply = p.locator('article[data-role="assistant"]').last();
  async function attach(note) {
    await reply.getByLabel("Feedback").fill(note);
    await reply.locator(".feedback button.primary").click();
    await files.filter({ hasText: note }).waitFor();
  }
  const image = reply.getByAltText("scene.png");
  await image.evaluate((img) => img.decode());
  await image.click();
  await attach("Light this area");
  await reply.getByTitle("clip.webm", { exact: true }).first().click();
  await reply.locator("video").evaluate(
    (v) =>
      new Promise((resolve) => {
        v.onseeked = () => resolve(true);
        v.currentTime = 1.25;
      }),
  );
  await btn("Pin frame");
  await reply.locator("video").click();
  await attach("Slow this down");
  await reply.getByTitle("room.wav", { exact: true }).first().click();
  await reply.getByLabel("Seek waveform").click();
  await attach("Lower this sound");
  await snap("game-feedback");
  await title("Send");
  await p.getByText("Feedback received.", { exact: true }).first().waitFor();
  const input = readFileSync(join(tmp, "feedback"), "utf8");
  assert.match(input, /fractions from the top left/);
  const items = JSON.parse(input.match(/Current attachments: (.+)/)[1]);
  assert.deepEqual(
    items.map((a) => a.mark.note),
    ["Light this area", "Slow this down", "Lower this sound"],
  );
  assert.ok(items.every((a) => a.path.includes("capture-")));
  for (const { mark } of items.slice(0, 2))
    assert.ok(Math.abs(mark.x - 0.5) < 0.02 && Math.abs(mark.y - 0.5) < 0.02);
  assert.equal(items[1].mark.time, 1.25);
  assert.ok(Math.abs(items[2].mark.time - 1) < 0.1);
  assert.equal(
    execFileSync("git", ["status", "--porcelain", "--", ".shed"], {
      cwd: repo,
      encoding: "utf8",
    }),
    "",
  );
  console.log(
    "Game capture pickup, draft preservation and marked follow-up passed",
  );
});
