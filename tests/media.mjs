import { desktop } from "./harness.mjs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { BoxGeometry } from "three";

function cube() {
  const geometry = new BoxGeometry();
  const positions = geometry.attributes.position.array;
  const data = Buffer.concat([
    Buffer.from(positions.buffer),
    Buffer.from(geometry.index.array.buffer),
  ]);
  const json = JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Counter", mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: data.length }],
    bufferViews: [
      { buffer: 0, byteLength: positions.byteLength },
      {
        buffer: 0,
        byteOffset: positions.byteLength,
        byteLength: geometry.index.array.byteLength,
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: positions.length / 3,
        type: "VEC3",
        min: [-0.5, -0.5, -0.5],
        max: [0.5, 0.5, 0.5],
      },
      {
        bufferView: 1,
        componentType: 5123,
        count: geometry.index.count,
        type: "SCALAR",
      },
    ],
  });
  const meta = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const ints = (...numbers) => Buffer.from(new Uint32Array(numbers).buffer);
  return Buffer.concat([
    ints(
      0x46546c67,
      2,
      meta.length + data.length + 28,
      meta.length,
      0x4e4f534a,
    ),
    meta,
    ints(data.length, 0x004e4942),
    data,
  ]);
}

await desktop("media", async ({ p, title, btn, label, repo, snap }) => {
  const media = (source, out) =>
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      source,
      "-t",
      "2",
      join(repo, out),
    ]);
  media("anullsrc=r=44100:cl=mono", "room.wav");
  media("testsrc2=size=320x240:rate=15", "clip.webm");
  writeFileSync(join(repo, "counter.glb"), cube());
  await title("Refresh");
  await btn("Assets");
  await title("Expand to full page");
  const filter = p.getByPlaceholder("Search files, folders", { exact: false });
  const inspector = p.locator(".inspectAsset");
  async function feedback(note) {
    await label("Feedback").fill(note);
    await inspector.locator(".feedback button.primary").click();
    await p.locator(".composer .draftFile").filter({ hasText: note }).waitFor();
  }
  await filter.fill("dish");
  await inspector.locator(".pinImage img").click();
  await feedback("Image center");
  await filter.fill("room.wav");
  const audio = inspector.locator("audio");
  await audio.evaluate(
    (a) =>
      a.readyState > 0 ||
      new Promise((resolve, reject) => {
        a.onloadedmetadata = resolve;
        a.onerror = reject;
      }),
  );
  assert.equal(await audio.evaluate((a) => a.duration), 2);
  await snap("audio");
  await filter.fill("clip");
  const video = inspector.locator("video");
  await video.evaluate(
    (v) =>
      new Promise((resolve, reject) => {
        v.onseeked = () => resolve(true);
        v.onerror = reject;
        v.currentTime = 1.25;
      }),
  );
  await btn("Attach current timestamp");
  await feedback("Movement");
  assert.match(
    await p.locator(".composer .attachments").innerText(),
    /0:01.25/,
  );
  await snap("video");
  await filter.fill("counter");
  await inspector.locator("canvas[aria-label^='3D model']").click();
  await feedback("Adjust scale");
  assert.match(
    await p.locator(".composer .attachments").innerText(),
    /Counter/,
  );
  await snap("model");
  console.log("Native image, audio, video and model checks passed");
});
