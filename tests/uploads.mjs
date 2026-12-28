import { desktop } from "./harness.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

await desktop("uploads", async ({ p, label, title, tmp }) => {
  const cached = () =>
    readdirSync(tmp).filter((n) => n.startsWith("shed-upload-"));
  const send = async () => {
    await label("Message").fill("Check the shared image");
    await title("Send");
  };
  const success = async (n) => {
    await p
      .locator(".answer strong")
      .filter({ hasText: "Image checked." })
      .nth(n - 1)
      .waitFor();
    await p.getByTitle("Send", { exact: true }).waitFor();
  };
  const reads = () => p.evaluate(() => window.recordedSizes);
  await p.evaluate(() => {
    window.recordedSizes = [];
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob) {
      window.recordedSizes.push(blob.size);
      read.call(this, blob);
      if (window.recordedSizes.length === window.cancelAt)
        document.querySelector('button[title="Stop"]').click();
    };
  });
  const data = Buffer.alloc(1024 * 1024 + 57, 74);
  const file = p.locator(".composer input[type=file]").first();
  await file.setInputFiles({
    name: "reference.bin",
    mimeType: "application/octet-stream",
    buffer: data,
  });
  await send();
  await success(1);
  const first = await reads();
  assert.equal(first.length, 5);
  assert(Math.max(...first) <= 256 * 1024);
  assert.equal(cached().length, 1);
  assert.deepEqual(readFileSync(join(tmp, cached()[0])), data);
  await send();
  await success(2);
  assert.deepEqual(await reads(), first);
  await p.evaluate(() => {
    window.cancelAt = window.recordedSizes.length + 2;
  });
  await file.setInputFiles({
    name: "abort.bin",
    mimeType: "application/octet-stream",
    buffer: data,
  });
  await send();
  await p
    .locator("article")
    .getByText("interrupted", { exact: true })
    .waitFor();
  assert.equal(cached().length, 1);
  await label("Message").evaluate((input) => {
    const f = new File(["x"], "oversize.bin");
    Object.defineProperty(f, "size", { value: 129 * 1024 * 1024 });
    const data = new DataTransfer();
    data.items.add(f);
    input.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true }),
    );
  });
  await send();
  await p.locator("article .prose").filter({ hasText: "128 MiB" }).waitFor();
  await send();
  await success(3);
  await p.locator("article").last().locator("summary").first().click();
  await p
    .locator("summary")
    .getByText("Unavailable earlier attachments:", { exact: false })
    .last()
    .waitFor();
  console.log(
    "Staging, cache reuse, mid-upload cancellation and historical file recovery passed",
  );
});
