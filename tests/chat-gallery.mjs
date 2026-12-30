import { desktop } from "./harness.mjs";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
await desktop("chat-gallery", async ({ p, label, title, repo, snap }) => {
  copyFileSync("docs/images/files.png", join(repo, "day.png"));
  copyFileSync("docs/images/design.png", join(repo, "night.png"));
  await label("Message").fill("Show both screenshots");
  await title("Send");
  const reply = p.locator('article[data-role="assistant"]');
  await reply.getByText("Scene review").waitFor();
  await reply.locator(".chatImage img").nth(1).waitFor();
  await reply
    .locator(".chatImage img")
    .evaluateAll((images) =>
      Promise.all(images.map((image) => image.decode())),
    );
  assert.equal(await reply.locator(".activity[open]").count(), 0);
  await snap("chat-gallery");
  await title("Expand day.png");
  const dialog = p.getByRole("dialog", { name: "File preview" });
  await dialog.getByAltText("day.png").waitFor();
  await p.keyboard.press("ArrowRight");
  await dialog.getByAltText("night.png").waitFor();
  await snap("chat-gallery-expanded");
  await title("Previous asset");
  await dialog.getByAltText("day.png").waitFor();
  await p.keyboard.press("Escape");
  await title("Chat gallery");
  await dialog.getByAltText("night.png").waitFor();
  await dialog.getByTitle("Attach to next message").click();
  await p.locator(".composer").getByText("night.png").waitFor();
  await reply.locator(".activity summary").first().click();
  await reply
    .locator(".toolRow summary")
    .filter({ hasText: "git status" })
    .click();
  await reply.locator(".toolDetail").getByText("clean").waitFor();
  const session = await p.context().newCDPSession(p);
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: 440,
    height: 740,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await snap("chat-gallery-compact");
  assert.ok(await reply.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  console.log(
    "Screenshot gallery, arrow keys, reattachment and tool details passed",
  );
});
