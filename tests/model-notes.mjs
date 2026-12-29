import { desktop } from "./harness.mjs";
import { servingCounter } from "./test-model.mjs";
import assert from "node:assert/strict";

await desktop(
  "model-notes",
  async ({ p, label, title, btn, restart, snap }) => {
    await p
      .locator(".composer input[type=file]")
      .first()
      .setInputFiles([servingCounter(), servingCounter(true)]);
    await label("Message").fill("Review the timing of the handoff.");
    await title("Send");
    await p
      .getByText("The handoff is ready for review.", { exact: false })
      .first()
      .waitFor();
    const canvas = p.locator(".feed .viewport canvas");
    await canvas.click();
    await label("New note on Cup #3").fill("Give this cup a wider base.");
    await btn("Add note");
    await label("Reply to note 1").fill(
      "Check the silhouette beside the stack of plates.",
    );
    await p.locator(".photoForm button").click();
    await p
      .getByText("Check the silhouette beside the stack of plates.")
      .waitFor();
    await p.locator(".feed").evaluate((el) => (el.scrollTop = 0));
    await snap("model-notes");
    assert.equal(await p.locator(".composer .draftFile").count(), 0);
    const size = await canvas.boundingBox();
    await canvas.click({
      position: { x: size.width / 2 + size.height * 0.45, y: size.height / 2 },
    });
    await label("New note on Cup #6").fill("Keep this cup as it is.");
    await btn("Add note");
    await p.getByTitle("Focus scene/0/2", { exact: true }).click();
    await p
      .locator(".feed .selectedObject")
      .filter({ hasText: "Cup #3" })
      .waitFor();
    await p.getByTitle("Focus scene/0/5", { exact: true }).click();
    await p
      .locator(".feed .selectedObject")
      .filter({ hasText: "Cup #6" })
      .waitFor();
    await title("Reset view");
    await title("Close notes");
    await p.locator(".feed .partChip").first().click();
    await p.locator(".feed .selectedObject").getByText("Cup #3").waitFor();
    await p
      .locator(".photoEntry[data-active=true]")
      .getByText("Mark done")
      .click();
    await p
      .locator(".photoEntry[data-active=true]")
      .getByText("Reopen")
      .click();
    await p.locator(".photoEntry").getByText("Attach to chat").click();
    await p.locator(".composer .draftFile").getByText("thread.md").click();
    await p
      .locator("dialog")
      .getByText(/scene\/0\/2/)
      .first()
      .waitFor();
    await p.keyboard.press("Escape");
    await p.locator(".feed .mediaTabs").getByTitle("counter.gltf").click();
    await canvas.click();
    await label("New note on Cup #3").fill("Another file, same mesh name");
    await btn("Add note");
    assert.equal(await p.locator(".photoEntry").count(), 1);
    await title("Close notes");
    await btn("2 notes / counter.glb");
    await p.getByText("Give this cup a wider base.", { exact: true }).waitFor();
    await p.waitForTimeout(500);
    p = await restart();
    await btn("2 notes / counter.glb");
    await p
      .getByText("Check the silhouette beside the stack of plates.")
      .waitFor();
    await p.locator(".feed .selectedObject").getByText("Cup #3").waitFor();
    console.log("Model notes, attachments and reload passed");
  },
);
