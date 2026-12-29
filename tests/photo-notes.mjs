import { strict as assert } from "node:assert";
import { desktop } from "./harness.mjs";

await desktop("notes", async ({ p, label, title, btn, snap, restart }) => {
  const data = await p.evaluate(() => {
    const surface = document.createElement("canvas");
    surface.width = 900;
    surface.height = 480;
    const g = surface.getContext("2d");
    function box(x, y, w, h, fill, r = 0) {
      g.fillStyle = fill;
      g.beginPath();
      g.roundRect(x, y, w, h, r);
      g.fill();
    }
    box(0, 0, 900, 480, "#352323");
    for (let i = 0; i < 18; i++)
      for (let j = 0; j < 10; j++)
        box(i * 50, j * 50, 49, 49, (i + j) % 2 ? "#af764b" : "#c88a5d");
    function counter(y) {
      box(64, y, 772, 106, "#693931", 14);
      box(64, y, 772, 90, "#efb678", 14);
      for (let i = 0; i < 7; i++) {
        box(76 + i * 108, y + 8, 100, 75, "#d18b50", 9);
        box(77 + i * 108, y + 7, 98, 72, "#fbd08a", 9);
      }
    }
    counter(40);
    counter(336);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = "52px Segoe UI Emoji";
    Array.from(
      "\u{1f345}\u{1f9c0}\u{1f966}\u{1f9c5}\u{1f95a}\u{1f958}\u{1f958}",
    ).forEach((v, i) => g.fillText(v, 126 + i * 108, 84));
    g.font = "90px Segoe UI Emoji";
    g.fillText("\u{1f9d1}\u200d\u{1f373}", 360, 240);
    box(558, 190, 268, 100, "#38261f", 14);
    g.fillStyle = "#ffdda6";
    g.font = "bold 34px Segoe UI";
    g.fillText("Orders    3", 693, 240);
    return surface.toDataURL().split(",")[1];
  });
  const file = {
    name: "kitchen.png",
    mimeType: "image/png",
    buffer: Buffer.from(data, "base64"),
  };
  await p.locator(".composer input[type=file]").first().setInputFiles(file);
  await label("Message").fill("Check the shared image for the kitchen layout.");
  await title("Send");
  await p.getByText("Image checked.", { exact: true }).waitFor();
  const img = p.locator(".feed .pinImage img");
  const { width, height } = await img.boundingBox();
  await img.click({ position: { x: width * 0.78, y: height * 0.39 } });
  await label("New note").fill("Test a private annotation");
  await btn("Add to draft only");
  assert.equal(await p.locator(".feed .photoMarker").count(), 0);
  await p
    .locator(".composer .draftFile")
    .getByTitle(/Remove/)
    .first()
    .click();
  await img.click({ position: { x: width * 0.78, y: height * 0.39 } });
  await label("New note").fill("Test an unfinished note");
  await title("Close notes");
  await btn("Resume note / kitchen.png");
  assert.equal(await label("New note").inputValue(), "Test an unfinished note");
  await label("New note").fill(
    "Move the order count above the counter. It covers the walking path here.",
  );
  await btn("Add note");
  await p.locator(".photoForm textarea").fill("Keep the number on the right.");
  await p.locator(".photoForm button").click();
  await p.getByText("Keep the number on the right.").waitFor();
  await p.locator(".feed").evaluate((el) => (el.scrollTop = 0));
  await snap("kitchen-notes");
  await btn("Mark done");
  await btn("Reopen");
  await title("Close notes");
  await p.locator(".feed .photoMarker").click();
  await p.locator(".photoEntry").getByText("Attach to chat").click();
  await p.locator(".composer .draftFile").getByText("thread.md").click();
  await p
    .locator("dialog")
    .getByText(/78%, 39%/)
    .first()
    .waitFor();
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".feed article").count(), 2);
  await label("Reply to note 1").fill("Unfinished reply");
  await new Promise((resolve) => setTimeout(resolve, 450));
  const again = await restart();
  await again.setViewportSize({ width: 700, height: 780 });
  await again.locator(".feed .photoMarker").click();
  await again.getByText("Keep the number on the right.").waitFor();
  assert.equal(
    await again.locator(".photoForm textarea").inputValue(),
    "Unfinished reply",
  );
  await again.locator(".photoSmall .photoMarker").waitFor();
  await again.getByTitle("Close notes").click();
  console.log("Pinned screenshot notes, explicit context and restart passed");
});
