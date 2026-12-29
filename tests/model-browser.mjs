import { browserFixture } from "./browser-fixture.mjs";
import { servingCounter } from "./test-model.mjs";
import assert from "node:assert/strict";
await browserFixture("model-browser", async (page) => {
  const input = page.locator("input");
  const fixture = servingCounter(true);
  await input.setInputFiles(fixture);
  const canvas = page.locator(".viewport canvas");
  await canvas.click();
  await page
    .getByLabel("New note on Cup #3")
    .fill("Could we widen the base of this cup?");
  await page.getByText("Add note", { exact: true }).click();
  await page.getByText("Switch profile").click();
  await page.locator(".photoForm").waitFor({ state: "hidden" });
  await page.getByText("1 note / counter.gltf").click();
  await page.getByTitle("Focus scene/0/2").waitFor();
  await page
    .getByLabel("Reply to note 1")
    .fill("Yes. Keep the rim the same size so the lid still fits.");
  await page.locator(".photoForm button").click();
  await page.getByText("Switch profile").click();
  await page.locator(".photoForm").waitFor({ state: "hidden" });
  await page.getByText("1 note / counter.gltf").click();
  await page.getByText("Bob", { exact: true }).waitFor();
  await page.locator(".selectedObject").getByText("Cup #3").waitFor();
  await page
    .locator(".work")
    .screenshot({ path: ".context/screens/model-browser.png" });
  assert.equal(await page.locator("output").textContent(), "");
  await page.getByText("Attach to chat").click();
  await page.locator("output").getByText("thread.md counter.gltf").waitFor();
  const json = JSON.parse(fixture.buffer.toString());
  json.nodes[3].translation[1] += 0.22;
  await input.setInputFiles({
    ...fixture,
    buffer: Buffer.from(JSON.stringify(json)),
  });
  await page.getByText(/different model version/).waitFor();
  assert.equal(
    await page.locator(".selectedObject").getByText("Cup #3").count(),
    0,
  );
  await input.setInputFiles(fixture);
  await page.locator(".selectedObject").getByText("Cup #3").waitFor();
  assert.equal(await page.getByText(/different model version/).count(), 0);
});
