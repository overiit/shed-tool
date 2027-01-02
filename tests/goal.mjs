import { desktop } from "./harness.mjs";
import assert from "node:assert/strict";
await desktop("goal", async ({ p, title, label, git, snap, restart }) => {
  const bar = p.getByLabel("Goal progress");
  const input = label("Message");
  await title("Goal mode");
  await input.fill("Finish the kitchen");
  await title("Start goal");
  await bar.getByText("Check the oven").waitFor();
  await input.fill("Unsent draft");
  await snap("goal-running");
  await bar.getByText("Goal met").waitFor({ timeout: 20000 });
  assert.equal(git("log", "-1", "--format=%s").trim(), "Add oven");
  assert.match(await bar.innerText(), /Turn 3/);
  assert.equal(await input.inputValue(), "Unsent draft");
  assert.equal(await p.locator('article[data-role="user"]').count(), 1);
  assert.doesNotMatch(
    await p.locator(".feed").innerText(),
    /SHED_GOAL|SHED_COMMIT/,
  );
  await title("Dismiss goal");
  await input.fill("/goal Retry the test");
  await input.press("Enter");
  await bar.getByText(/Retrying/).waitFor();
  await bar.getByText("Retried successfully.").waitFor({ timeout: 15000 });
  await title("Dismiss goal");
  await input.fill("/goal Choose a color");
  await title("Start goal");
  await bar.getByText("Which color?").waitFor();
  await input.fill("Make it blue");
  await title("Resume goal");
  await bar.getByText("Verified blue.").waitFor();
  await title("Dismiss goal");
  await input.fill("/goal Keep testing");
  await label("Goal turn limit").selectOption("3");
  await title("Start goal");
  await bar.getByText("Check again").waitFor();
  await title("Pause goal");
  await bar.getByText("Goal paused").waitFor();
  await p.waitForTimeout(2300);
  assert.match(await bar.innerText(), /Turn 1/);
  await title("Resume goal");
  await bar.getByText(/Turn limit reached/).waitFor({ timeout: 20000 });
  assert.match(await bar.innerText(), /Turn 4/);
  await title("Resume goal");
  await bar.getByText("Continuing").waitFor();
  await p.waitForTimeout(450);
  const reopened = await restart();
  await reopened.getByText("Shed restarted. Resume to continue.").waitFor();
  await reopened.getByTitle("End goal").click();
  assert.equal(await reopened.getByLabel("Goal progress").count(), 0);
  console.log(
    "Goal loop, commit, fallback, retry, pause, limits, resume and restart passed",
  );
});
