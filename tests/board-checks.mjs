import assert from "node:assert/strict";
export async function footer(p) {
  const bounds = await p.locator("dialog[open] footer").evaluate((f) => {
    const dialog = f.closest("dialog").getBoundingClientRect();
    const bar = f.getBoundingClientRect();
    return [
      bar.left - dialog.left,
      dialog.right - bar.right,
      dialog.bottom - bar.bottom,
    ];
  });
  assert(
    bounds.every((gap) => Math.abs(gap) <= 2),
    JSON.stringify(bounds),
  );
}

export async function exerciseBoard({ p, btn, label, title, snap }) {
  await p.getByText("Create your first task", { exact: true }).waitFor();
  assert.equal(await p.getByText("Capture", { exact: true }).count(), 0);
  await snap("board-empty");
  const create = async (task, stage, details = "") => {
    if (!stage) await btn("Create your first task");
    else await title("Add to " + stage);
    await label("Title").fill(task);
    if (details) {
      await label("Description").click();
      await p.keyboard.type(details);
    }
    await footer(p);
    await btn("Save");
    await p.locator("dialog[open]").waitFor({ state: "detached" });
    await p.getByRole("button", { name: task, exact: true }).waitFor();
  };
  await create(
    "Review table lighting",
    null,
    "Look for hard shadows under the tables.",
  );
  await create(
    "Add oven timer",
    "To do",
    "Try a softer bell near the end of each round.",
  );
  await create("Playtest the dinner rush", "In progress");
  await create("Fix empty orders", "Done");
  const card = p.getByRole("button", {
    name: "Review table lighting",
    exact: true,
  });
  await card.press("Shift+ArrowRight");
  await p
    .locator(".taskBoard section[data-stage='1']")
    .getByText("Review table lighting")
    .waitFor();
  await card.dragTo(
    p.locator(".taskBoard section[data-stage='2'] .laneCreate"),
  );
  await p
    .locator(".taskBoard section[data-stage='2']")
    .getByText("Review table lighting")
    .waitFor();
  await snap("board-filled");
  await create("Discard this task", "To do");
  const discard = p.getByRole("button", {
    name: "Discard this task",
    exact: true,
  });
  const trash = p.locator(".taskTrash");
  const dropInTrash = async () => {
    await discard.hover();
    await p.mouse.down();
    await discard.hover({ position: { x: 12, y: 12 } });
    await trash.hover({ position: { x: 16, y: 16 } });
    await trash.hover();
    await p.locator('.taskTrash[data-over="true"]').waitFor();
    await p.mouse.up();
    await trash.waitFor({ state: "hidden" });
  };
  await dropInTrash();
  await btn("Cancel");
  await dropInTrash();
  await p
    .locator("dialog[open]")
    .getByText("Continue", { exact: true })
    .click();
  await discard.waitFor({ state: "detached" });
  await btn("List");
  await p.locator(".listBoard").waitFor();
  await snap("board-list");
  await title("Task actions for Add oven timer");
  await btn("Move to Done");
  await p
    .locator(".taskBoard section[data-stage='3']")
    .getByText("Add oven timer")
    .waitFor();
  await label("Find a task").fill("stage:review");
  assert.equal(await p.locator(".boardItem").count(), 1);
  await card.press("Shift+ArrowLeft");
  await p.locator('[aria-label="Find a task"]:focus').waitFor();
  await label("Find a task").fill("stage:done");
  await p
    .getByRole("button", { name: "Add oven timer", exact: true })
    .press("Shift+ArrowLeft");
  await p.locator('.boardItem[aria-label="Fix empty orders"]:focus').waitFor();
  await label("Find a task").fill("no-such-task");
  await p.getByText("No matching tasks").waitFor();
  await title("Clear search");
}
