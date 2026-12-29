import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("idea-feedback", async (a, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    const member = await fetch(new URL("v1/keys", url), {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: JSON.stringify({ label: "Reviewer" }),
    }).then((r) => r.json());
    const connect = (page, nickname, secret) =>
      page.evaluate((c) => window.connectTeam(c), {
        url,
        nickname,
        key: secret,
        deviceId: randomUUID(),
      });
    const b = await open();
    await connect(a, "Alex", key);
    await connect(b, "Robin", member.key);
    const button = (p, name) => p.getByRole("button", { name, exact: true });
    const click = (p, name) => button(p, name).click();
    const reason =
      "People export all locations at once. One button per row makes the list harder to scan.";
    const title = "Export each location inline";
    const shot = async (p, name) => {
      const dialog = p.getByRole("dialog");
      await dialog
        .locator("img")
        .evaluateAll((images) => Promise.all(images.map((i) => i.decode())));
      await p.evaluate(() => document.fonts.ready);
      assert(
        await dialog
          .locator(".dialogbody")
          .evaluate((el) => el.scrollWidth === el.clientWidth),
      );
      await dialog.screenshot({ path: ".context/screens/" + name + ".png" });
    };
    await a.evaluate(() => window.seed());
    await b.getByTitle("Dismiss suggestion").waitFor();
    await b.waitForFunction(
      () => window.entries()[0]?.attachments.length === 2,
    );
    await b.getByTitle("Dismiss suggestion").click();
    await b.getByLabel("Reason (optional)").fill(reason);
    await shot(b, "dismiss-feedback");
    await click(b, "Cancel");
    await a.getByTitle("Inspect suggestions").click();
    await a.getByTitle("Dismiss suggestion").click();
    await b.getByTitle("Dismiss suggestion").click();
    await b.getByLabel("Reason (optional)").fill(reason);
    await click(b, "Dismiss");
    await a.waitForFunction(() => window.entries()[0]?.stage === "Dismissed");
    await a.getByText(/This suggestion changed/).waitFor();
    assert(await button(a, "Dismiss").isDisabled());
    await a.keyboard.press("Escape");
    await click(a, "Dismissed");
    await a.getByText(reason, { exact: false }).first().waitFor();
    assert.equal(await a.evaluate(() => window.saved()), reason);
    await a.getByPlaceholder("Find a suggestion").fill("harder to scan");
    await button(a, "Edit reason").waitFor();
    await a.getByPlaceholder("Find a suggestion").fill("");
    await click(a, "Investigate");
    await a.evaluate(() => window.probe());
    await click(a, "References");
    await a.getByText(/^Dismissed suggestions/).click();
    assert(!/Sensitive|Excluded/.test(await a.getByRole("dialog").innerText()));
    const feedback = (p) =>
      p.getByRole("checkbox", {
        name: "Dismissed suggestion / " + title,
        exact: true,
      });
    await feedback(a).check();
    await click(b, "Dismissed");
    await click(b, "Edit reason");
    await b
      .getByLabel("Reason (optional)")
      .fill(reason + "\nTry a toolbar instead.");
    await click(b, "Save reason");
    await a.getByText(/References changed/).waitFor();
    assert(await button(a, "Add to draft").isDisabled());
    await click(a, "Cancel");
    const writes = [];
    a.on("request", (r) => {
      if (["POST", "PUT"].includes(r.method()) && !r.url().includes("presence"))
        writes.push(new URL(r.url()).pathname);
    });
    await click(a, "References");
    await a.getByLabel("Find references").fill("toolbar");
    await feedback(a).check();
    const concept = a.getByRole("checkbox", {
      name: "concept-1.png / " + title,
      exact: true,
    });
    assert(!(await concept.isChecked()));
    assert(!/Sensitive|Excluded/.test(await a.getByRole("dialog").innerText()));
    assert.deepEqual(await a.evaluate(() => window.draft()), []);
    await shot(a, "feedback-references");
    await click(a, "Add to draft");
    const files = await a.evaluate(() => window.draft());
    assert.equal(files.length, 1);
    assert.equal(
      files[0].text,
      "Dismissed suggestion: " +
        title +
        "\nReason: " +
        reason +
        "\nTry a toolbar instead.",
    );
    await a.setViewportSize({ width: 405, height: 760 });
    await click(a, "References");
    await a.getByText(/^Dismissed suggestions/).click();
    assert(await feedback(a).isDisabled());
    await concept.check();
    await shot(a, "feedback-narrow");
    await click(a, "Add to draft");
    assert.deepEqual(
      (await a.evaluate(() => window.draft())).map((f) => f.file),
      [files[0].file, "concept-1.png"],
    );
    await click(a, "References");
    await a.getByText(/^Dismissed suggestions/).click();
    await a.evaluate(() => window.restrict());
    await feedback(a).waitFor({ state: "detached" });
    assert(await button(a, "Add to draft").isDisabled());
    assert.deepEqual(writes, []);
    await click(b, "Restore");
    assert(await b.evaluate(() => !window.entries()[0].dismissalReason));
    await a.waitForFunction(
      () =>
        window.entries()[0].stage === "Suggested" &&
        !window.entries()[0].dismissalReason,
    );
    console.log(
      "Team dismissal, stale edit, opt-in feedback and concept references passed",
    );
  }),
);
