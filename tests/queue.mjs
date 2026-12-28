import { desktop } from "./harness.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
await desktop("queue", async ({ p, label, title, tmp, snap, restart }) => {
  const input = label("Message");
  const prompt = async (stage) => {
    await input.fill("Queue fixture " + stage);
    if (stage !== "start")
      await p
        .locator(".composer input[type=file]")
        .first()
        .setInputFiles({
          name: stage + ".txt",
          mimeType: "text/plain",
          buffer: Buffer.from(stage),
        });
  };
  await prompt("start");
  await title("Send");
  await p.getByText("Planning first pass.", { exact: true }).waitFor();
  const live = p.getByLabel("Current agent activity");
  await live.waitFor();
  assert.match(
    await live.innerText(),
    /Codex[\s\S]*\d+:\d\d[\s\S]*inspect serving counts/,
  );
  await prompt("queued");
  if (process.argv.includes("--resume")) {
    await p.getByRole("button", { name: "Assets", exact: true }).click();
    await p
      .getByTitle("Attach dish.png", { exact: true })
      .click({ force: true });
    await title("Close assets");
  }
  await input.press("Enter");
  const queue = p.locator(".messageQueue");
  await queue.getByText("queued.txt").waitFor();
  if (process.argv.includes("--resume")) {
    await title("Stop");
    await queue.getByTitle("Resume queue").waitFor();
    await p.waitForTimeout(500);
    const reopened = await restart();
    const saved = reopened.locator(".messageQueue");
    await saved.getByText("queued.txt").waitFor();
    await saved.getByText("dish.png").waitFor();
    await saved.getByTitle("Resume queue").click();
    await reopened
      .locator("article")
      .filter({ hasText: "Queued turn complete." })
      .locator(".finalAnswer")
      .waitFor();
    assert(
      readFileSync(join(tmp, "queue-queued"), "utf8").includes("queued.txt"),
    );
    console.log("Paused queue and attachment survived desktop restart");
    return;
  }
  await prompt("steer");
  await snap("queue");
  await title("Stop this response and send now with chat context");
  await p
    .getByText("Steering complete.", { exact: true })
    .waitFor({ timeout: 20000 });
  const result = p
    .locator("article")
    .filter({ hasText: "Queued turn complete." });
  await result.locator(".finalAnswer").waitFor({ timeout: 20000 });
  assert(
    !(await result.locator(".prose").innerText()).includes("Checking context."),
  );
  assert(
    (await result.locator(".progressNotes").textContent()).includes(
      "Checking context.",
    ),
  );
  await result.hover();
  await snap("queue-final");
  await result.getByTitle("Attach code to composer").click();
  await p.locator(".composer").getByText("snippet.js").waitFor();
  assert.equal(await queue.count(), 0);
  assert.equal(await live.count(), 0);
  const steer = readFileSync(join(tmp, "queue-steer"), "utf8");
  const queued = readFileSync(join(tmp, "queue-queued"), "utf8");
  assert(
    steer.includes("Planning first pass.") &&
      steer.includes("steer.txt") &&
      !steer.includes("queued.txt"),
  );
  assert(
    queued.includes("Steering complete.") && queued.includes("queued.txt"),
  );
  console.log("Steering, attachments, queue ordering and final answer passed");
});
