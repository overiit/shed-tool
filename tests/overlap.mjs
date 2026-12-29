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
    await send(b, { baseRevision, body });
    await a.waitForFunction(() => window.entries().length === 2);
    const compare = async () => {
      await a.getByTitle("Sync status").click();
      await a.getByRole("button", { name: /conflict copy/ }).click();
      await a.getByRole("dialog", { name: "Compare task edits" }).waitFor();
    };
    const btn = (name) => a.getByRole("button", { name, exact: true });
    await compare();
    await a.getByText("Older value", { exact: true }).waitFor();
    assert.equal(await btn("Use title").count(), 0);
    await btn("Use description").click();
    await a.screenshot({ path: ".context/screens/compare-edits.png" });
    await send(b, { baseRevision: head, title: "Check sunset visibility" });
    await btn("Review latest").waitFor();
    assert(await btn("Update original for team").isDisabled());
    await btn("Review latest").click();
    await a.setViewportSize({ width: 460, height: 770 });
    await btn("Use description").click();
    await a.evaluate(() => window.failSave());
    await btn("Update original for team").click();
    await a.getByText(/could not be saved on this device/).waitFor();
    assert.equal(
      await a.evaluate(
        (id) => window.entries().find((x) => x.id === id).body,
        id,
      ),
      "Check the restaurant at sunset.",
    );
    await btn("Update original for team").click();
    await b.waitForFunction(
      ({ id, body }) =>
        window.entries().some((e) => e.id === id && e.body === body),
      { id, body },
    );
    await a.waitForFunction(
      (id) => !window.entries().find((x) => x.id === id).awaitingEcho,
      id,
    );
    const entries = await a.evaluate(() => window.restore());
    assert.equal(entries.length, 2);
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
    console.log(
      "Concurrent edits, changed revision, selective update, peer delivery and saved review passed",
    );
  }),
);
