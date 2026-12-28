import { desktop } from "./harness.mjs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { BoxGeometry } from "three";

function cube(texture, inline = false, flip = false) {
  const geometry = new BoxGeometry();
  const positions = geometry.attributes.position.array;
  const uv = geometry.attributes.uv.array;
  if (flip) for (let i = 0; i < uv.length; i += 2) uv[i] = 1 - uv[i];
  const imageOffset =
    positions.byteLength + geometry.index.array.byteLength + uv.byteLength;
  const data = Buffer.concat([
    Buffer.from(positions.buffer),
    Buffer.from(geometry.index.array.buffer),
    Buffer.from(uv.buffer),
    texture,
    Buffer.alloc((4 - (texture.length % 4)) % 4),
  ]);
  const json = JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Counter", mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, TEXCOORD_0: 2 },
            indices: 1,
            material: 0,
          },
        ],
      },
    ],
    extensionsUsed: ["KHR_materials_unlit"],
    materials: [
      {
        extensions: { KHR_materials_unlit: {} },
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      },
    ],
    textures: [{ source: 0 }],
    images: [{ bufferView: 3, mimeType: "image/png" }],
    buffers: [
      {
        byteLength: data.length,
        uri: inline
          ? "data:application/octet-stream;base64," + data.toString("base64")
          : undefined,
      },
    ],
    bufferViews: [
      { buffer: 0, byteLength: positions.byteLength },
      {
        buffer: 0,
        byteOffset: positions.byteLength,
        byteLength: geometry.index.array.byteLength,
      },
      {
        buffer: 0,
        byteOffset: imageOffset - uv.byteLength,
        byteLength: uv.byteLength,
      },
      { buffer: 0, byteOffset: imageOffset, byteLength: texture.length },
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
      {
        bufferView: 2,
        componentType: 5126,
        count: uv.length / 2,
        type: "VEC2",
      },
    ],
  });
  if (inline) return json;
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
  const texture = Buffer.from(
    await p.evaluate(() => {
      const tile = document.createElement("canvas");
      tile.width = tile.height = 16;
      const g = tile.getContext("2d");
      g.fillStyle = "#ff00ff";
      g.fillRect(0, 0, 8, 16);
      g.fillStyle = "#00ffff";
      g.fillRect(8, 0, 8, 16);
      return tile.toDataURL().split(",")[1];
    }),
    "base64",
  );
  writeFileSync(join(repo, "counter.glb"), cube(texture));
  writeFileSync(join(repo, "island.gltf"), cube(texture, true));
  await title("Refresh");
  await btn("Assets");
  await p.getByTitle("Collapse to side panel").waitFor();
  const filter = p.getByPlaceholder("Search files, tag:", { exact: false });
  const inspector = p.locator(".inspectAsset");
  async function feedback(note) {
    await label("Feedback").fill(note);
    await inspector.locator(".feedback button.primary").click();
    await p.locator(".composer .draftFile").filter({ hasText: note }).waitFor();
  }
  await filter.fill("dish");
  const app = p.url();
  await p.evaluate(() => {
    const capture = (e) => {
      const a = e.target.closest("a[download]");
      if (!a) return;
      e.preventDefault();
      document.removeEventListener("click", capture, true);
      window.saved = { name: a.download, url: a.href };
    };
    document.addEventListener("click", capture, true);
  });
  await inspector.getByTitle("Download", { exact: true }).click();
  await p.waitForFunction(() => window.saved);
  const download = await p.evaluate(async () => ({
    ...window.saved,
    bytes: [
      ...new Uint8Array(await (await fetch(window.saved.url)).arrayBuffer()),
    ],
  }));
  assert.match(download.url, /^blob:/);
  assert.equal(download.name, "dish.png");
  assert.deepEqual(
    Buffer.from(download.bytes),
    readFileSync(join(repo, "dish.png")),
  );
  assert.equal(p.url(), app);
  await inspector.locator(".pinImage img").click();
  await feedback("Image center");
  const image = inspector.locator(".pinImage img");
  const src = await image.getAttribute("src");
  assert.match(src, /\?v=/);
  writeFileSync(join(repo, "dish.png"), texture);
  await p.waitForFunction(
    (prev) =>
      [
        ".inspectAsset .pinImage img",
        '.shelfTile[title="dish.png"] img',
        ".composer .draftFile img",
      ].every((selector) => {
        const node = document.querySelector(selector);
        return node && node.src !== prev && node.naturalWidth === 16;
      }),
    src,
    { timeout: 10000 },
  );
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
  const canvas = inspector.locator("canvas[aria-label^='3D model']");
  for (const name of ["island.gltf", "counter.glb"]) {
    await filter.fill(name);
    await inspector.locator("figcaption").filter({ hasText: name }).waitFor();
    await canvas.waitFor();
    const png = await canvas.screenshot();
    const painted = await p.evaluate(async (base64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + base64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const pixels = g.getImageData(0, 0, c.width, c.height).data;
      let pink = 0,
        cyan = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 2] < 190) continue;
        if (pixels[i] > 190 && pixels[i + 1] < 65) pink++;
        if (pixels[i] < 65 && pixels[i + 1] > 190) cyan++;
      }
      return { pink, cyan };
    }, png.toString("base64"));
    console.log(name, painted);
    assert(
      painted.pink > 100 && painted.cyan > 100,
      name + " texture was not visible",
    );
  }
  const tile = p.locator('.shelfTile[title="counter.glb"] img');
  const thumb = await tile.getAttribute("src");
  const old = await canvas.elementHandle();
  const prior = await canvas.screenshot();
  const replacement = cube(texture, false, true);
  assert.equal(
    replacement.length,
    readFileSync(join(repo, "counter.glb")).length,
  );
  writeFileSync(join(repo, "counter.glb"), replacement);
  await p.waitForFunction(
    ({ old, thumb }) => {
      const img = document.querySelector('.shelfTile[title="counter.glb"] img');
      return (
        !old.isConnected && img && img.src !== thumb && img.naturalWidth > 0
      );
    },
    { old, thumb },
    { timeout: 10000 },
  );
  assert.notDeepEqual(await canvas.screenshot(), prior);
  await canvas.click();
  await feedback("Adjust scale");
  assert.match(
    await p.locator(".composer .attachments").innerText(),
    /Counter/,
  );
  await snap("model");
  console.log("Native image, audio, video and model checks passed");
});
