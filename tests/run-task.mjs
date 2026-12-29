import assert from "node:assert/strict";
import { browserFixture } from "./browser-fixture.mjs";

await browserFixture("run-task", async (p) => {
  const open = async (mode) => {
    await p.evaluate((mode) => window.openReport(mode), mode);
    await p.getByLabel("Run report text").waitFor();
  };
  const btn = (name) =>
    p.getByRole("button", { name, exact: true }).last().click();
  const saved = () => p.evaluate(() => window.fixture);
  const snap = (name) =>
    p.screenshot({ path: ".context/screens/" + name + ".png" });
  await open("team");
  await p.getByLabel("Run report text").fill("Private annotated report");
  await p.getByLabel("Include recent output").check();
  await p.getByLabel("Output to include").fill("private hidden output");
  await btn("Create task");
  await p.getByLabel("Task title").fill("Check table shadows at dusk");
  await p
    .getByLabel("Steps to reproduce")
    .fill(
      "Open the dining room\nSet the time to dusk\nMove a chair under the window",
    );
  await p.getByLabel("Expected").fill("The chair casts one soft shadow.");
  await p.getByLabel("Observed").fill("A second shadow flickers on the floor.");
  await p.getByLabel(/Include last Git/).check();
  await p.getByLabel(/Include local result/).check();
  await snap("run-task");
  await btn("Review task");
  await snap("run-task-review");
  await p.getByRole("heading", { name: "Steps to reproduce" }).waitFor();
  const preview = await p.locator(".taskProof pre").textContent();
  assert.match(preview, /Tests failed \(exit 1\)/);
  assert.match(preview, /92fbb829d9b2/);
  assert.equal((await saved()).sent.length, 0);
  await btn("Edit");
  assert.equal(
    await p.getByLabel("Task title").inputValue(),
    "Check table shadows at dusk",
  );
  await btn("Review task");
  await btn("Create team task");
  await p.waitForFunction(() => window.fixture.sent.length === 1);
  const result = await saved();
  assert.equal(result.project.entries.length, 1);
  assert.equal(result.project.messages.length, 0);
  assert.equal(result.files.length, 0);
  assert.equal(result.chat.draft, "Keep my chat draft");
  assert.equal(result.sent[0][0], "entry");
  assert.equal(result.sent[0][1].body, preview);
  assert.equal(result.sent[0][1].type, "task");
  assert.deepEqual(result.sent[0][1].files, []);
  assert.doesNotMatch(
    JSON.stringify(result.sent),
    /Private annotated|do-not-share|private hidden|Keep my chat draft|sensitive-run-id|\/demo/,
  );
  await p
    .getByRole("status")
    .filter({ hasText: "Waiting for team sync" })
    .waitFor();
  assert.equal(
    await p.getByLabel("Run report text").inputValue(),
    "Private annotated report",
  );
  assert.equal(
    await p.getByLabel("Output to include").inputValue(),
    "private hidden output",
  );
  await btn("Cancel");
  await open("private");
  assert.equal(await p.getByRole("button", { name: "Create task" }).count(), 0);
  await btn("Cancel");
  await open("team");
  await btn("Create task");
  await p.getByLabel("Task title").fill("Keep this local");
  await btn("Review task");
  await p.evaluate(
    () => (window.fixture.project.config.projectId = "different"),
  );
  await btn("Create team task");
  await p.getByRole("alert").waitFor();
  assert.equal((await saved()).sent.length, 0);
  await p.keyboard.press("Escape");
  await btn("Continue");
  await btn("Cancel");
  for (const field of ["finished", "report"]) {
    await open("team");
    await btn("Create task");
    await p.getByLabel("Task title").fill("Copy this draft");
    if (field === "report") await btn("Review task");
    await p.evaluate((field) => window.invalidate(field), field);
    await p.getByRole("alert").waitFor();
    if (field === "report") await btn("Edit");
    assert.equal(
      await p.getByLabel("Task title").inputValue(),
      "Copy this draft",
    );
    assert(
      await p
        .getByRole("button", { name: "Review task", exact: true })
        .isDisabled(),
    );
    await p.getByLabel("Task title").fill("");
    await btn("Cancel");
    await btn("Cancel");
  }
  for (const mode of ["decline", "offline", "disk", "reject"]) {
    await open(mode);
    await btn("Create task");
    await p.getByLabel("Task title").fill("Retry " + mode);
    await btn("Review task");
    await btn(mode === "offline" ? "Save local task" : "Create team task");
    if (mode === "decline") {
      await p.getByText(/task was not added/).waitFor();
      await btn("Create team task");
    }
    if (mode === "disk") {
      await p.getByText(/local storage failed/).waitFor();
      await btn("Retry local save");
    }
    const local = mode === "offline" || mode === "reject";
    await p
      .getByRole("status")
      .filter({ hasText: local ? "Local only" : "Waiting for team sync" })
      .waitFor();
    assert.equal((await saved()).sent.length, local ? 0 : 1);
    const persisted = await p.evaluate(() => window.reloadTasks());
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].localOnly, local);
    assert.equal(persisted[0].awaitingEcho, !local);
    if (!local) {
      const after = await p.evaluate(() => window.echo());
      assert.equal(after.length, 1);
      assert.equal(after[0].awaitingEcho, false);
      assert.equal(after[0].localOnly, false);
      await p
        .getByRole("status")
        .filter({ hasText: "Shared with your team." })
        .waitFor();
    }
    await btn("Cancel");
  }
  await open("local");
  await p.setViewportSize({ width: 430, height: 680 });
  await btn("Create task");
  await p.getByLabel("Task title").fill("Check soup steam");
  await snap("run-task-narrow");
  assert(
    await p
      .locator(".runTask")
      .evaluate((el) => el.clientWidth >= el.scrollWidth),
  );
  await btn("Review task");
  await btn("Save local task");
  const local = await saved();
  assert.equal(local.project.entries.length, 1);
  assert.equal(local.project.entries[0].body, "");
  assert.equal(local.sent.length, 0);
  console.log(
    "Run tasks passed: explicit preview, local save, team task, private block, destination changes and draft isolation",
  );
});
