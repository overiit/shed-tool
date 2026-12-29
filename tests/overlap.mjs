import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("overlap", async (a, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    const member = await fetch(new URL("v1/keys", url), {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: JSON.stringify({ label: "Reviewer" }),
    }).then((r) => r.json());
    const b = await open();
    for (const [p, nickname, secret] of [
      [a, "Alex", key],
      [b, "Robin", member.key],
    ]) {
      await p.evaluate((config) => window.connectTeam(config), {
        url,
        nickname,
        key: secret,
        deviceId: randomUUID(),
      });
    }
    const payloads = [];
    a.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/events"))
        payloads.push(r.postData());
    });
    const id = randomUUID();
    const send = async (p, fields) => {
      const revision = randomUUID();
      await p.evaluate((row) => window.editTask(row), {
        id,
        revision,
        ...fields,
      });
      return revision;
    };
    const baseRevision = await send(a, {});
    const head = await send(a, { baseRevision, title: "Test sunset lighting" });
    const body =
      "Walk to the window. Are the order tickets readable after sunset?";
    for (let i = 0; i < 17; i++) {
      const other = randomUUID();
      const previous = await send(a, { id: other });
      await send(a, {
        id: other,
        baseRevision: previous,
        body: "Newer checklist",
      });
    }
    await a.waitForFunction(
      () =>
        window.entries().filter((r) => r.body === "Newer checklist").length ===
        17,
    );
    await a.evaluate(() => window.restart());
    await a.waitForFunction(() => window.ready());
    await send(b, { baseRevision, body });
    await a.waitForFunction(() => window.entries().length === 19);
    await a.evaluate(() =>
      window.editLocal(window.entries().find((r) => r.needsReview).id, {
        stage: "Done",
      }),
    );
    await a.waitForFunction(() =>
      window
        .entries()
        .some((r) => r.needsReview && !r.awaitingEcho && r.stage === "Done"),
    );
    await b.waitForFunction(() =>
      window
        .entries()
        .some(
          (r) =>
            r.needsReview &&
            r.stage === "Done" &&
            r.reviewFields?.includes("body"),
        ),
    );
    const compare = async (type = "task") => {
      await a.getByTitle("Sync status").click();
      await a.getByRole("button", { name: /conflict copy/ }).click();
      await a
        .getByRole("dialog", { name: "Compare " + type + " edits" })
        .waitFor();
    };
    const btn = (name) => a.getByRole("button", { name, exact: true });
    await compare();
    await a.getByText("Older value", { exact: true }).waitFor();
    assert.equal(await btn("Use title").count(), 0);
    await btn("Use description").click();
    await a.screenshot({ path: ".context/screens/compare-edits.png" });
    await a.evaluate(() => window.pauseSync());
    await a.getByText(/Reconnect and wait/).waitFor();
    assert(await btn("Update original for team").isDisabled());
    await btn("Use description").click();
    assert(await btn("Keep both").isEnabled());
    await a.evaluate(() => window.resumeSync());
    await btn("Use description").click();
    await a.evaluate(() => window.delayBackup());
    await btn("Update original for team").click();
    await btn("Continue").click();
    await a.waitForFunction(() => !!window.releaseBackup);
    await send(b, { baseRevision: head, title: "Check sunset visibility" });
    await a.waitForFunction(() =>
      window.entries().some((r) => r.title === "Check sunset visibility"),
    );
    await a.evaluate(() => window.releaseBackup());
    await btn("Review latest").waitFor();
    assert(await btn("Update original for team").isDisabled());
    await btn("Review latest").click();
    assert.equal(
      await a.evaluate(async () => (await window.restore()).backup),
      undefined,
    );
    await a.getByText(/Someone may already have applied/).waitFor();
    await a.setViewportSize({ width: 460, height: 770 });
    await btn("Use description").click();
    await a.evaluate(() => window.failSave());
    await btn("Update original for team").click();
    await btn("Continue").click();
    await a.getByText(/could not be saved on this device/).waitFor();
    assert.equal(
      await a.evaluate(
        (id) => window.entries().find((x) => x.id === id).body,
        id,
      ),
      "Check the restaurant at sunset.",
    );
    await a.evaluate(() => window.holdEcho());
    await btn("Update original for team").click();
    await btn("Continue").click();
    await b.waitForFunction(
      ({ id, body }) =>
        window.entries().some((e) => e.id === id && e.body === body),
      { id, body },
    );
    await a.context().setOffline(true);
    await a.waitForFunction(() =>
      window.entries().some((r) => r.reviewPending && r.reviewEvent),
    );
    await a.evaluate((id) => window.editLocal(id, { stage: "Done" }), id);
    await a.evaluate(() => window.releaseEcho());
    await a.context().setOffline(false);
    await a.waitForFunction(
      (id) => !window.entries().find((x) => x.id === id).awaitingEcho,
      id,
    );
    const { entries, backup } = await a.evaluate(() => window.restore());
    assert.equal(backup[0].body, "Check the restaurant at sunset.");
    assert.deepEqual(entries.find((r) => r.reviewSource === id).reviewFields, [
      "body",
    ]);
    assert.equal(entries.length, 19);
    await a.getByTitle("Sync status").click();
    await btn("Text before updates").click();
    await a
      .getByText("Check the restaurant at sunset.", { exact: true })
      .waitFor();
    assert.equal(
      entries.find((r) => r.id === id).title,
      "Check sunset visibility",
    );
    assert.equal(entries.find((r) => r.id === id).body, body);
    assert(!entries.some((r) => r.needsReview));
    assert.equal(
      await b.evaluate(
        () => window.entries().filter((r) => r.needsReview).length,
      ),
      1,
    );
    await a.keyboard.press("Escape");
    await send(b, {
      baseRevision: randomUUID(),
      title: "Unavailable revision",
    });
    await a.waitForFunction(() => window.entries().length === 20);
    await compare();
    await a.getByText(/no common revision/).waitFor();
    assert.equal(await btn("Use title").count(), 0);
    await btn("Keep both").click();
    assert.equal(
      await a.evaluate(
        async () =>
          (await window.restore()).entries.filter((e) => e.needsReview).length,
      ),
      0,
    );
    const disputed = randomUUID();
    const start = await send(a, { id: disputed, title: "Window reflections" });
    const latest = await send(a, {
      id: disputed,
      baseRevision: start,
      title: "Window reflection quality",
    });
    await b.waitForFunction(
      (rev) => window.entries().some((r) => r.revision === rev),
      latest,
    );
    await send(b, {
      id: disputed,
      baseRevision: start,
      title: "Window reflections",
      body: "Compare with the outside view.",
    });
    await a.waitForFunction(() =>
      window
        .entries()
        .some((r) => r.needsReview && r.title.startsWith("Window")),
    );
    await compare();
    await btn("Use description").click();
    await a.evaluate(() => window.holdEcho());
    await send(b, {
      id: disputed,
      baseRevision: latest,
      title: "Window reflection quality",
      body: "Use the street outside.",
    });
    await b.waitForFunction(
      (id) =>
        window
          .entries()
          .some((r) => r.id === id && r.body === "Use the street outside."),
      disputed,
    );
    await btn("Update original for team").click();
    await btn("Continue").click();
    await a.waitForFunction(() =>
      window.entries().some((r) => r.reviewPending),
    );
    await a.evaluate(() => window.releaseEcho());
    await a.waitForFunction(
      (id) =>
        window
          .entries()
          .some(
            (r) =>
              r.id === id &&
              !r.awaitingEcho &&
              r.body === "Use the street outside.",
          ),
      disputed,
    );
    await a.waitForFunction(
      (id) =>
        window
          .entries()
          .filter(
            (r) => r.reviewSource === id && r.needsReview && !r.reviewPending,
          ).length === 2,
      disputed,
    );
    for (let i = 0; i < 2; i++) {
      await a.getByTitle("Sync status").click();
      await a
        .getByRole("button", { name: /Window.*conflict copy/ })
        .first()
        .click();
      await btn("Keep both").click();
    }
    const doc = randomUUID();
    const first = await send(a, {
      id: doc,
      type: "doc",
      title: "Lighting notes",
    });
    await a.waitForFunction(
      (id) => window.entries().some((r) => r.id === id),
      doc,
    );
    await a.evaluate((id) => window.rememberDraft(id), doc);
    await send(b, {
      id: doc,
      type: "doc",
      baseRevision: first,
      title: "Lighting guide",
    });
    await a.waitForFunction(
      (id) =>
        window
          .entries()
          .some((r) => r.id === id && r.title === "Lighting guide"),
      doc,
    );
    await a.evaluate(() =>
      window.editLocal(null, { body: "Unpublished document text" }),
    );
    await compare("document");
    await btn("Use description").click();
    await btn("Update original for team").click();
    await btn("Cancel").click();
    await btn("Close").last().click();
    await a.evaluate(() => window.unlink());
    await compare("document");
    assert.equal(await btn("Use description").count(), 0);
    await btn("Keep both").click();
    assert(
      !(await a.evaluate(() => window.entries().some((r) => r.needsReview))),
    );
    await a.getByTitle("Sync status").click();
    await btn("Text before updates").click();
    await btn("Clear saved text").click();
    await btn("Continue").click();
    await a.getByTitle("Sync status").click();
    assert.equal(await btn("Text before updates").count(), 0);
    assert.deepEqual(
      await a.evaluate(async () => (await window.restore()).backup),
      [],
    );
    assert(payloads.length > 0);
    assert(
      !payloads.some((p) =>
        /review(Event|Source|Project|Original|Base|Pending|Fields)|needsReview|beforeReview|Unpublished document text/.test(
          p,
        ),
      ),
    );
    console.log(
      "Concurrent edits, changed revision, selective update, peer delivery and saved review passed",
    );
  }),
);
