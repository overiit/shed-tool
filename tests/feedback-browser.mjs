import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("feedback-browser", async (a, open, origin) =>
  withServer(origin, async ({ url, key }) => {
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
    await a.getByTitle("Close thread").click();
    await a.locator(".teamReply").click();
    assert(await a.getByLabel("Ask for feedback").isChecked());
    await a.getByText("Request feedback", { exact: true }).click();
    await b.locator(".teamQuestions").getByText(question).waitFor();
    await a.evaluate(() => window.reportVersion());
    await b.getByText(/Ali \/ 41fd6403/).waitFor();
    const click = (name) =>
      b.getByRole("button", { name, exact: true }).click();
    assert.deepEqual(await b.evaluate(() => window.calls), []);
    await b.evaluate(() => (window.pending = true));
    await click("Test pushed version");
    await b.waitForFunction(() => window.pendingPreview);
    await b.getByText("Downloading history 56%").waitFor();
    await b.getByText(/Stops after 10 min.*4 hours total/).waitFor();
    assert.equal(await b.getByText(/98%/).count(), 0);
    assert.equal(
      await b.getByLabel("Download progress").getAttribute("value"),
      "56",
    );
    await b.screenshot({ path: ".context/screens/transfer-progress.png" });
    await click("Cancel download");
    await b.waitForFunction(() => window.cancelled);
    await b.evaluate(() => (window.pending = false));
    await click("Test pushed version");
    await b.getByText(/reported a different commit/).waitFor();
    await b.getByText(/Downloaded from origin\/lighting/).waitFor();
    await b.screenshot({ path: ".context/screens/test-shared.png" });
    await click("Test version");
    await b
      .getByRole("dialog", { name: "Confirm action" })
      .getByText("Cancel")
      .click();
    assert.equal(await b.evaluate(() => window.started), undefined);
    await click("Test version");
    await click("Continue");
    const launch = await b.evaluate(() => window.started);
    assert.equal(launch.run.sha, "89ab3201955d42af6ceedd9d6f89d22f80041b25");
    assert.equal(launch.run.shared, true);
    assert.equal(launch.program.name, "preview");
    assert.equal(launch.run.tracking, "refs/remotes/origin/lighting");
    await b.waitForFunction(() => window.launch !== undefined);
    await b.locator(".teamQuestions button").click();
    await b.getByText(/No local test/).waitFor();
    assert.equal(await b.locator(".testResult button").count(), 0);
    const outgoing = [];
    b.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/events"))
        outgoing.push(JSON.parse(r.postData()));
    });
    await b.evaluate(() => window.launch());
    await b
      .locator(".teamQuestions")
      .getByText(/Share your result for 89ab3201/)
      .waitFor();
    const localDraft = b.getByPlaceholder("Reply to teammates only");
    await b.screenshot({ path: ".context/screens/team-share-result.png" });
    await localDraft.fill("private draft sentinel");
    await click("Pass");
    await b
      .getByRole("dialog", { name: "Confirm action" })
      .getByText("Cancel")
      .click();
    assert.equal(outgoing.length, 0);
    await click("Needs work");
    await click("Continue");
    const resultText =
      "Needs work on commit " + "89ab3201955d42af6ceedd9d6f89d22f80041b25";
    await a
      .locator(".threadMsg")
      .getByText(resultText, { exact: true })
      .waitFor();
    await a
      .locator(".teamQuestions")
      .getByText("Robin / Needs work / 89ab3201")
      .waitFor();
    await b.getByText(/Result shared for 89ab3201/).waitFor();
    const reviews = outgoing.filter((e) => e.payload?.feedback?.tested);
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0].payload.role, "comment");
    assert.equal(reviews[0].payload.text, resultText);
    assert.deepEqual(reviews[0].payload.files, []);
    assert.deepEqual(reviews[0].payload.events, []);
    assert(!JSON.stringify(outgoing).includes("sentinel"));
    assert.equal(await localDraft.inputValue(), "private draft sentinel");
    await a.screenshot({ path: ".context/screens/team-review-result.png" });
    for (const mode of ["failed start", "failed input", "cancel", "success"]) {
      await a.evaluate((mode) => window.shell(mode), mode);
      if (mode.startsWith("failed"))
        await a.waitForFunction(() => window.shellFailed);
      else {
        await a.waitForFunction(() => !!window.releaseInput);
        assert.equal(await a.locator(".testResult button").count(), 0);
        if (mode === "cancel") await a.evaluate(() => window.stopShell());
        await a.evaluate(() => window.releaseInput());
        if (mode === "cancel")
          await a.waitForFunction(() => window.cancelledShell);
      }
      if (mode !== "failed start")
        assert.deepEqual(await a.evaluate(() => window.input), [
          "test app & exit",
        ]);
      if (mode !== "success")
        assert.equal(await a.locator(".testResult button").count(), 0);
    }
    await a.getByRole("button", { name: "Pass", exact: true }).click();
    await a.getByRole("button", { name: "Continue", exact: true }).click();
    await b
      .locator(".teamQuestions")
      .getByText(/2 reports \/ 1 Pass \/ 1 Needs work/)
      .waitFor();
    await localDraft.fill("");
    await b.getByTitle("Close thread").click();
    await b.evaluate(() => (window.offline = true));
    await click("Test pushed version");
    await b.getByText(/Cannot verify/).waitFor();
    assert(
      await b
        .getByRole("button", { name: "Test version", exact: true })
        .isDisabled(),
    );
    await b.evaluate(() => (window.offline = false));
    await click("Check again");
    await b.getByText(/Downloaded from origin\/lighting/).waitFor();
    assert(
      await b
        .getByRole("button", { name: "Test version", exact: true })
        .isEnabled(),
    );
    await click("Cancel");
    await b.locator(".requestFilter").click();
    assert.equal(await b.locator(".sharedSpace").count(), 1);
    await b.locator(".teamQuestions button").click();
    await b.getByTitle("Close thread").click();
    await click("Reply to Ali");
    assert(
      await b
        .getByPlaceholder("Reply to teammates only")
        .evaluate((el) => el === document.activeElement),
    );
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
    await b.locator(".lastComment").getByText("Robin").waitFor();
    await b.screenshot({ path: ".context/screens/team-conversation.png" });
    await b.getByLabel("Find workspace or person").fill("tickets");
    assert.equal(await b.locator(".sharedSpace").count(), 1);
    await b.getByLabel("Find workspace or person").fill("");
    await b.setViewportSize({ width: 490, height: 690 });
    await b.screenshot({ path: ".context/screens/team-question-small.png" });
    await a.getByText("Close request").click();
    await a.getByText("Continue", { exact: true }).click();
    await b.locator(".teamQuestions button").waitFor({ state: "detached" });
    await a.getByText("Feedback closed", { exact: true }).waitFor();
    await b.locator(".requestFilter").waitFor({ state: "detached" });
    const replay = await open();
    await connect(replay, "Robin", member.key);
    await replay.locator(".teamReply").click();
    await replay.getByText("Feedback closed", { exact: true }).waitFor();
    assert.equal(await replay.locator(".teamQuestions").count(), 0);
    await replay
      .locator(".threadMsg")
      .getByText(resultText, { exact: true })
      .waitFor();
    await b.setViewportSize({ width: 1280, height: 840 });
    await b.locator(".teamReply").click();
    const draft = b.getByPlaceholder("Reply to teammates only");
    await draft.fill("Keep the original draft");
    const replyButton = b.getByRole("button", { name: "Reply to Ali" });
    await replyButton.hover();
    await a.evaluate(() => window.sendQuestion("Inspect the new timer."));
    await b.locator(".teamPost").getByText("Inspect the new timer.").waitFor();
    assert.equal(await draft.inputValue(), "Keep the original draft");
    await click("Reply to Ali");
    assert.equal(await draft.inputValue(), "Keep the original draft");
    await b.mouse.move(1, 1);
    await draft.focus();
    await click("Reply to Ali");
    await b.locator(".threadMsg").getByText("Inspect the new timer.").waitFor();
    assert.equal(await draft.inputValue(), "");
    await draft.fill("Second draft");
    await b.locator(".teamReply").first().click();
    assert.equal(await draft.inputValue(), "Keep the original draft");
    console.log(
      "Feedback, replies, draft switching, closure and replay passed",
    );
  }),
);
