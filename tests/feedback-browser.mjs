import { browserFixture } from "./browser-fixture.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "feedback-")),
  key = randomUUID();
await browserFixture("feedback-browser", async (a, open, origin) => {
  const server = spawn("bun", ["sync/server.ts"], {
    windowsHide: true,
    env: {
      ...process.env,
      SHED_OWNER_KEY: key,
      SHED_DATA: root,
      SHED_PORT: "0",
      SHED_ORIGINS: origin,
    },
  });
  try {
    const [message] = await once(server.stdout, "data");
    const url = message.toString().trim().split(" at ")[1];
    const member = await fetch(new URL("v1/keys", url), {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: JSON.stringify({ label: "Reviewer" }),
    }).then((r) => r.json());
    assert(member.key);
    const b = await open();
    const connect = (p, nickname, key) =>
      p.evaluate((args) => window.connectTeam(args), {
        url,
        nickname,
        key,
        deviceId: randomUUID(),
      });
    await connect(a, "Ali", key);
    await connect(b, "Robin", member.key);
    await a.evaluate(() => window.sendQuestion());
    await a.getByText("Reply", { exact: true }).click();
    await a.getByLabel("Ask for feedback").check();
    const question =
      "Can you still read the order tickets from the back table?";
    await a.getByPlaceholder("What should teammates check?").fill(question);
    await a.getByText("Request feedback", { exact: true }).click();
    await b.locator(".teamQuestions").getByText(question).waitFor();
    await b.locator(".requestFilter").click();
    assert.equal(await b.locator(".sharedSpace").count(), 1);
    await b.locator(".teamQuestions button").click();
    await b
      .getByPlaceholder("Reply to teammates only")
      .fill("The text is legible, but the timer gets lost in the shadows.");
    await b
      .locator(".discussionPane")
      .getByText("Reply", { exact: true })
      .click();
    await a
      .locator(".threadMsg")
      .getByText(/legible/)
      .waitFor();
    mkdirSync(".context/screens", { recursive: true });
    await a.screenshot({ path: ".context/screens/team-question.png" });
    await b.getByTitle("Close thread").click();
    await b.getByLabel("Find workspace or person").fill("tickets");
    assert.equal(await b.locator(".sharedSpace").count(), 1);
    await b.getByLabel("Find workspace or person").fill("");
    await b.setViewportSize({ width: 490, height: 690 });
    await b.screenshot({ path: ".context/screens/team-question-small.png" });
    await a.getByText("Close request").click();
    await b.locator(".teamQuestions button").waitFor({ state: "detached" });
    await a.getByText("Feedback closed", { exact: true }).waitFor();
    await b.locator(".requestFilter").waitFor({ state: "detached" });
    const replay = await open();
    await connect(replay, "Robin", member.key);
    await replay.getByText(/replies/).click();
    await replay.getByText("Feedback closed", { exact: true }).waitFor();
    assert.equal(await replay.locator(".teamQuestions").count(), 0);
    console.log("Feedback, replies, closure and replay passed");
  } finally {
    if (server.exitCode === null) {
      const closed = once(server, "exit");
      server.kill();
      await closed;
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  }
});
