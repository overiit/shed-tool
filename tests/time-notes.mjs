import { desktop } from "./harness.mjs";
import { sound } from "./test-sound.mjs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

await desktop(
  "time-notes",
  async ({ p, label, title, btn, tmp, snap, restart }) => {
    const clip = join(tmp, "tray.webm");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x5E7C78:s=640x360:r=20:d=3,drawgrid=width=50:height=50:thickness=3:color=0x4C6962,drawbox=x=0:y=50:w=640:h=100:color=0x573B30:t=fill,drawbox=x=0:y=40:w=640:h=100:color=0xB68C68:t=fill,drawbox=x=216:y=48:w=182:h=84:color=0x343737:t=fill,drawbox=x=240:y=58:w=62:h=62:color=0xFFF9E6:t=fill,drawbox=x=401:y=158:w=134:h=96:color=0xF9D488:t=4",
      "-f",
      "lavfi",
      "-i",
      "color=c=0xFDF0C6:s=68x60:r=20:d=3,drawbox=x=12:y=10:w=44:h=30:color=0xD17034:t=fill,drawbox=x=16:y=36:w=36:h=12:color=0x71412F:t=fill",
      "-filter_complex",
      "overlay=x=40+220*t:y=181",
      "-an",
      "-threads",
      "1",
      clip,
    ]);
    await p
      .locator(".composer input[type=file]")
      .first()
      .setInputFiles([
        {
          name: "tray.webm",
          mimeType: "video/webm",
          buffer: readFileSync(clip),
        },
        sound(),
      ]);
    await label("Message").fill("Review the timing of the handoff.");
    await title("Send");
    await p
      .getByText("The handoff is ready for review.", { exact: false })
      .first()
      .waitFor();
    const jump = async (tag, t) => {
      await p.waitForFunction(
        (tag) => document.querySelector(".feed " + tag)?.readyState >= 1,
        tag,
      );
      await p.locator(".feed " + tag).evaluate(
        (el, t) =>
          new Promise((resolve) => {
            el.addEventListener("seeked", resolve, { once: true });
            el.currentTime = t;
          }),
        t,
      );
    };
    const video = p.locator(".feed video");
    await p.waitForFunction(
      () => document.querySelector(".feed video")?.readyState >= 1,
    );
    await video.evaluate((el) => el.dispatchEvent(new Event("emptied")));
    await p.getByRole("button", { name: "Loading media..." }).waitFor();
    assert(await p.locator(".feed .timestamp").isDisabled());
    await video.evaluate((el) => el.dispatchEvent(new Event("loadedmetadata")));
    await jump("video", 1.75);
    await btn("Note at playhead");
    await label("New note at 0:01.75").fill(
      "Stop the tray inside the yellow line.",
    );
    await btn("Add note");
    await label("Reply to note 1").fill(
      "Try slowing it down just before this frame.",
    );
    await p.locator(".photoForm button").click();
    await btn("Mark done");
    await title("Close notes");
    await jump("video", 0.1);
    await p.locator(".feed .timePin").click();
    await p.waitForFunction(
      () =>
        Math.abs(document.querySelector(".feed video").currentTime - 1.75) <
        0.01,
    );
    await btn("Reopen");
    await p.locator(".feed").evaluate((el) => (el.scrollTop = 0));
    await snap("video-review");
    assert.equal(await p.locator(".composer .draftFile").count(), 0);
    await p.locator(".feed .mediaTabs").getByTitle("tray.wav").click();
    await jump("audio", 1.25);
    await btn("Note at playhead");
    await label("New note at 0:01.25").fill(
      "Fade out the second impact sooner.",
    );
    await btn("Add note");
    await title("Close notes");
    await btn("1 note / tray.wav");
    await snap("sound-review");
    await p.locator(".photoEntry").getByText("Attach to chat").click();
    await p.locator(".composer .draftFile").getByText("thread.md").click();
    await p
      .locator("dialog")
      .getByText(/0:01.25/)
      .first()
      .waitFor();
    await p.keyboard.press("Escape");
    assert.equal(await p.locator(".feed article").count(), 2);
    await title("Close notes");
    await btn("1 note / tray.webm");
    await p.waitForFunction(
      () =>
        Math.abs(document.querySelector(".feed video")?.currentTime - 1.75) <
        0.01,
    );
    await title("Close notes");
    await jump("video", 0.25);
    await btn("Note at playhead");
    await label("New note at 0:00.25").fill("Review transition");
    await jump("video", 1.33);
    await btn("Note at playhead");
    assert.equal(await label("New note at 0:01.33").inputValue(), "");
    await label("New note at 0:01.33").fill("Later moment");
    await p.locator(".feed .mediaTabs").getByTitle("tray.wav").click();
    await btn("Resume note at 0:00.25 / tray.webm");
    assert.equal(
      await label("New note at 0:00.25").inputValue(),
      "Review transition",
    );
    await p.waitForTimeout(500);
    p = await restart();
    await p.setViewportSize({ width: 700, height: 780 });
    await btn("1 note / tray.webm");
    await p.waitForFunction(
      () =>
        Math.abs(
          document.querySelector(".photoSmall video")?.currentTime - 1.75,
        ) < 0.01,
    );
    await p.getByText("Try slowing it down just before this frame.").waitFor();
    await title("Close notes");
    await btn("Resume note at 0:01.33 / tray.webm");
    assert.equal(
      await label("New note at 0:01.33").inputValue(),
      "Later moment",
    );
    console.log("Timestamp, seek, thread and attachment checks passed");
  },
);
