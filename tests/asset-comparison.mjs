import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { browserFixture } from "./browser-fixture.mjs";

const fixture = (source, format, options = []) =>
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      source,
      ...options,
      "-f",
      format,
      "pipe:1",
    ],
    { maxBuffer: 4000000 },
  ).toString("base64");
const sound = (length, rate) =>
  fixture(
    "anoisesrc=color=pink:duration=" +
      length +
      ":amplitude=0.01:sample_rate=16000:seed=" +
      rate,
    "wav",
    ["-af", "afade=t=in:d=1,afade=t=out:st=" + (length - 2) + ":d=2"],
  );
const frame = (color, video = false, scale = 1) =>
  fixture(
    "color=c=0x20323d:s=480x270:d=4:r=12,drawbox=x=0:y=160:w=480:h=110:color=0x304c53:t=fill,drawbox=x=110:y=110:w=260:h=80:color=0x734430:t=fill,drawbox=x=120:y=190:w=20:h=64:color=0x522d2a:t=fill,drawbox=x=340:y=190:w=20:h=64:color=0x522d2a:t=fill,drawbox=x=200:y=78:w=80:h=32:color=" +
      color +
      ":t=fill,scale=iw*" +
      scale +
      ":ih*" +
      scale +
      ":flags=neighbor",
    video ? "webm" : "image2pipe",
    video
      ? ["-c:v", "libvpx", "-deadline", "realtime"]
      : ["-frames:v", "1", "-c:v", "png"],
  );

await browserFixture("asset-comparison", async (p) => {
  const open = async (path, before, after, references) => {
    await p.evaluate((args) => window.compareAsset(args), {
      path,
      before,
      after,
      references,
    });
    await p.getByText(path, { exact: true }).waitFor();
  };
  const snap = (name) =>
    p.screenshot({ path: ".context/screens/" + name + ".png" });
  const title = (name) => p.getByTitle(name, { exact: true }).click();
  const button = (name) => p.getByRole("button", { name, exact: true }).click();
  const position = async (seconds) => {
    const timeline = p.getByLabel("Comparison timeline");
    await timeline.focus();
    await timeline.press("Home");
    await timeline.press("ArrowRight");
    await timeline.evaluate((el, time) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(el, time);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, seconds);
  };
  const pair = p.locator(".pairedMedia").locator("audio,video");
  const sync = async (expected) => {
    const times = await pair.evaluateAll((items) =>
      items.map((el) => el.currentTime),
    );
    assert.equal(times.length, 2);
    for (let i = 0; i < times.length; i++)
      assert(Math.abs(times[i] - expected[i]) < 0.08, JSON.stringify(times));
  };
  const before = sound(3, 4),
    after = sound(6, 7);
  await open("audio/kitchen-ambience.wav", before, after);
  await p.locator(".peaks").nth(1).waitFor();
  await position(1.25);
  await sync([1.25, 1.25]);
  await snap("compare-audio");
  await title("Play both");
  await p.waitForFunction(
    () => document.querySelector("audio").currentTime > 1.5,
  );
  await position(3.2);
  await p.waitForFunction(
    () => document.querySelectorAll("audio")[1].currentTime > 3.3,
  );
  await position(1);
  await p.waitForFunction(
    () => document.querySelector("audio").currentTime > 1.1,
  );
  await button("Listen to before");
  assert.deepEqual(
    await pair.evaluateAll((items) => items.map((el) => el.muted)),
    [false, true],
  );
  await title("Pause both");
  await position(5);
  await sync([3, 5]);
  await p.getByText("Ended").waitFor();
  await title("Back to start");
  await sync([0, 0]);
  const waveform = p.getByLabel("Seek before");
  for (let i = 0; i < 4; i++) {
    assert.equal(await waveform.inputValue(), "0");
    await waveform.press("End");
    await sync([3, 3]);
    if (i < 3) await title("Back to start");
  }
  await title("Attach before");
  assert.deepEqual(
    await p.evaluate(() => [window.attached.file.name, window.attached.source]),
    ["HEAD-kitchen-ambience.wav", "HEAD / audio/kitchen-ambience.wav"],
  );
  await button("Separate controls");
  await p.locator("audio[controls]").nth(1).waitFor();
  await button("Link playback");
  await p.locator(".peaks").nth(1).waitFor();
  const a = "0x85909b",
    b = "0xf6bd73";
  await open("movies/kitchen-intro.webm", frame(a, true), frame(b, true));
  await p.locator("video").nth(1).waitFor();
  await p.locator(".transport button:enabled").first().waitFor();
  await position(1);
  await sync([1, 1]);
  await title("Play both");
  await p.waitForFunction(
    () => document.querySelector("video").currentTime > 1.35,
  );
  await title("Pause both");
  const time = await pair.first().evaluate((el) => el.currentTime);
  await sync([time, time]);
  await snap("compare-video");
  await title("Play both");
  await p.evaluate(() => {
    window.previous = [...document.querySelectorAll("video")];
  });
  await title("Refresh comparison");
  await p.locator(".transport button:enabled").first().waitFor();
  assert(
    await p.evaluate(() =>
      window.previous.every((el) => el.paused && !el.hasAttribute("src")),
    ),
  );
  await p.setViewportSize({ width: 430, height: 680 });
  await snap("compare-video-narrow");
  assert(
    await p
      .locator(".fileCompare")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await p.setViewportSize({ width: 1440, height: 940 });
  await open("art/table.png", frame(a), frame(b));
  await button("Swipe comparison");
  await p.locator(".swipeBody").click({ position: { x: 50, y: 80 } });
  assert(+(await p.getByLabel("Image split").inputValue()) < 25);
  await snap("compare-wipe");
  await button("Difference");
  const pixels = await p.locator(".swipeBody canvas").evaluate((canvas) => {
    const ctx = canvas.getContext("2d");
    return [
      [0, 0],
      [210, 85],
    ].map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data));
  });
  assert.deepEqual(pixels[0], [0, 0, 0, 255]);
  assert.notDeepEqual(pixels[1], pixels[0]);
  await snap("compare-difference");
  const original = frame(a),
    larger = frame(b, false, 2);
  const bytes = (value) => Buffer.from(value, "base64").length;
  const sizeText = (value) => bytes(value).toLocaleString("en-US") + " B";
  await open("art/restaurant/pass.png", original, larger, {
    usedBy: [
      "scenes/restaurant/Kitchen.tscn",
      "scenes/tutorial/FirstService.tscn",
      "themes/restaurant/ServiceCounter.tres",
    ],
  });
  const labels = p.locator(".versionLabel");
  const verifyLabels = async () => {
    await labels.nth(1).getByText("960 x 540 px").waitFor();
    await labels.first().getByText("480 x 270 px").waitFor();
    await labels.first().getByText(sizeText(original)).waitFor();
    await labels.nth(1).getByText(sizeText(larger)).waitFor();
    assert(
      (await p.locator(".compareAction").first().innerText()).includes(
        (bytes(larger) - bytes(original)).toLocaleString("en-US") +
          " bytes larger",
      ),
    );
  };
  await verifyLabels();
  assert.equal(
    await p.evaluate(() => window.calls.some((x) => x.op === "related")),
    false,
  );
  const toggle = () => p.locator(".assetReferences summary").click();
  await toggle();
  await p.getByText("scenes/restaurant/Kitchen.tscn").waitFor();
  await snap("compare-impact");
  await button("scenes/restaurant/Kitchen.tscn");
  assert.equal(
    await p.evaluate(() => window.opened),
    "scenes/restaurant/Kitchen.tscn",
  );
  const revision = p.getByLabel("Compare from");
  await revision.selectOption("refs/heads/production");
  await labels.first().getByText("960 x 540 px").waitFor();
  await p.getByText("Identical contents").waitFor();
  await revision.selectOption("HEAD");
  await verifyLabels();
  await button("Swipe comparison");
  await verifyLabels();
  await button("Difference");
  await verifyLabels();
  await revision.selectOption("refs/heads/production");
  await labels.first().getByText("960 x 540 px").waitFor();
  await p.getByText("0 changed pixels.", { exact: false }).waitFor();
  await revision.selectOption("HEAD");
  await verifyLabels();
  await p.setViewportSize({ width: 430, height: 680 });
  await snap("compare-impact-narrow");
  assert(
    (await p.locator(".compareAction small").first().boundingBox()).height < 48,
  );
  assert(
    await p
      .locator(".fileCompare")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  assert.equal(
    await p.evaluate(
      () => window.calls.filter((x) => x.op === "related").length,
    ),
    1,
  );
  await title("Refresh comparison");
  await verifyLabels();
  await p.locator(".assetReferences[open] li").first().waitFor();
  await p.evaluate(() => window.renderHead("f45ba711"));
  await p.waitForFunction(
    () => window.calls.filter((x) => x.op === "related").length === 3,
  );
  await verifyLabels();
  await p.evaluate(() => window.showInspector());
  await p.getByText("Used by (3)").click();
  await button("scenes/restaurant/Kitchen.tscn");
  assert.equal(
    await p.evaluate(() => window.shown),
    "scenes/restaurant/Kitchen.tscn",
  );
  await open("art/restaurant/plate.png", larger, original, {
    usedBy: [],
    limited: true,
    failOnce: true,
  });
  await toggle();
  await p.getByText(/Could not check references/).waitFor();
  await button("Retry");
  await p.getByText(/Scan limit reached/).waitFor();
  await p.getByText(/No matching references/).waitFor();
  await p.getByText(/bytes smaller/).waitFor();
  await labels.first().getByText("960 x 540 px").waitFor();
  await labels.last().getByText("480 x 270 px").waitFor();
  await toggle();
  await p.getByText(/Scan limit reached/).waitFor({ state: "detached" });
  await title("Refresh comparison");
  await p.waitForFunction(
    () => window.calls.filter((x) => x.op === "file").length === 4,
  );
  assert.equal(
    await p.evaluate(
      () => window.calls.filter((x) => x.op === "related").length,
    ),
    2,
  );
  await p.setViewportSize({ width: 1440, height: 940 });
  await open(
    "audio/missing.wav",
    Buffer.from(
      "version https://git-lfs.github.com/spec/v1\noid sha256:" +
        "a".repeat(64) +
        "\nsize 100",
    ).toString("base64"),
    after,
  );
  await p.getByText(/Only a Git LFS pointer/).waitFor();
  assert.equal(await pair.count(), 0);
  assert.deepEqual(
    await p.evaluate(() => window.calls.map((x) => x.op).sort()),
    ["file", "file", "history"],
  );
  console.log(
    "Linked audio, video, seek, narrow layout, attachments, swipe, differences, dimensions, file sizes, reference checks and LFS fallback passed",
  );
});
