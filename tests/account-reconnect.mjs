import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";

await browserFixture("account-reconnect", async (p, _open, origin) =>
  withServer(origin, async ({ url: base, key: owner }) => {
    const url = new URL(base).origin;
    const call = async (path, body, method = body ? "POST" : "GET") => {
      const r = await fetch(url + "/v1/" + path, {
        method,
        headers: { authorization: "Bearer " + owner },
        body: JSON.stringify(body),
      });
      assert(r.ok, "Server request failed: " + r.status);
      return r.json();
    };
    const member = await call("keys", { label: "Studio" });
    const kitchen = await call("projects", { name: "Kitchen" });
    const bakery = await call("projects", { name: "Bakery" });
    await p.evaluate((args) => window.setup(args), {
      url,
      owner,
      key: member.key,
      projects: [kitchen, bakery],
    });
    const row = p
      .locator(".directoryItem .serverProject")
      .filter({ hasText: "Kitchen" });
    const button = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    const snapshot = () => p.evaluate(() => window.snapshot());
    await row.click();
    const prompt = p.getByRole("dialog", {
      name: "Choose a sign-in for Kitchen",
    });
    await prompt.waitFor();
    const text = await p.locator("body").innerText();
    assert(!text.includes(owner) && !text.includes(member.key));
    mkdirSync(".context/screens", { recursive: true });
    await p.screenshot({ path: ".context/screens/account-reconnect.png" });
    await p.setViewportSize({ width: 390, height: 680 });
    assert(await prompt.evaluate((e) => e.scrollWidth <= e.clientWidth));
    await p.screenshot({
      path: ".context/screens/account-reconnect-small.png",
    });
    await button("Cancel");
    await p.setViewportSize({ width: 1200, height: 820 });
    assert.equal(await p.evaluate(() => window.openCount), 0);

    const held = [Promise.withResolvers(), Promise.withResolvers()];
    const entered = [Promise.withResolvers(), Promise.withResolvers()];
    await p.route("**/v1/session", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const i =
        (await route.request().allHeaders()).authorization === "Bearer " + owner
          ? 0
          : 1;
      entered[i].resolve();
      await held[i].promise;
      return i === 0 ? route.continue() : route.abort();
    });
    const enteredWithin = (i) =>
      Promise.race([
        entered[i].promise,
        new Promise((_, reject) =>
          setTimeout(
            () => reject(Error("Sign-in request missing: " + i)),
            5000,
          ).unref(),
        ),
      ]);
    await p.evaluate(() => window.startOriginal());
    await enteredWithin(0);
    await row.click();
    await button("Keep project sign-in");
    await p.waitForFunction(() => window.openCount === 1);
    assert.equal((await snapshot()).account, "original");
    await row.click();
    await button("Use server sign-in");
    held[0].resolve();
    await enteredWithin(1);
    assert.match(
      await p.evaluate(() => window.tryJob()),
      /Wait for the new sign-in/,
    );
    held[1].resolve();
    await p.getByText(/Sign-in unchanged/).waitFor();
    assert(await p.evaluate(() => window.hasClient()));
    assert.equal((await snapshot()).account, "original");
    await p.unroute("**/v1/session");
    const version = await call("version");
    const headers = {
      "X-Shed-Version": version.release,
      "X-Shed-Protocol": String(version.protocol),
      "X-Shed-Min-Protocol": String(version.minimum),
      "Access-Control-Expose-Headers":
        "X-Shed-Version,X-Shed-Protocol,X-Shed-Min-Protocol",
    };
    for (const status of [401, 404, 429, 503]) {
      await p.route("**/v1/session", (route) =>
        route.fulfill({ status, headers, json: { error: "Test rejection" } }),
      );
      await row.click();
      await button("Use server sign-in");
      await p.getByText(/Sign-in unchanged.*Test rejection/).waitFor();
      assert(await p.evaluate(() => window.hasClient()));
      assert.equal((await snapshot()).account, "original");
      await p.unroute("**/v1/session");
    }

    const blocked = async (route) =>
      ["PUT", "POST"].includes(route.request().method())
        ? route.abort()
        : route.continue();
    await p.route("**/v1/projects/**", blocked);
    assert.equal(await p.evaluate(() => window.queue(false)), 2);
    await p.unroute("**/v1/projects/**", blocked);
    await p.route("**/v1/session", (route) => route.abort());
    await row.click();
    await button("Use server sign-in");
    await p.getByText(/Sign-in unchanged/).waitFor();
    assert.equal(await p.evaluate(() => window.openCount), 1);
    assert.equal((await snapshot()).account, "original");
    await p.unroute("**/v1/session");
    await row.click();
    await button("Use server sign-in");
    await p.waitForFunction(() => window.openCount === 2);
    assert.deepEqual(await snapshot(), {
      account: "member",
      otherUnchanged: true,
      retained: true,
      sharesTyping: false,
    });
    const events = async () =>
      (await call("projects/" + kitchen.id + "/events?after=0")).events;
    async function checkEvents(count, keyId) {
      for (let i = 0; i < 60; i++) {
        const log = await events();
        if (log.length >= count) {
          assert.equal(log.length, count);
          assert.equal(log.at(-1).keyId, keyId);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw Error("Queued changes did not reach the server");
    }
    await checkEvents(1, member.id);
    await p.route("**/v1/projects/**", blocked);
    assert.equal(await p.evaluate(() => window.queue(true)), 2);
    await p.unroute("**/v1/projects/**", blocked);
    await call("keys/" + member.id, undefined, "DELETE");
    const invalid = p.evaluate(
      (key) =>
        window.rejoin(key).then(
          () => false,
          () => true,
        ),
      member.key,
    );
    await button("Continue");
    assert(await invalid);
    assert.equal((await snapshot()).account, "none");
    const renewed = await call("keys", { label: "Studio" });
    const reconnect = p.evaluate((key) => window.rejoin(key), renewed.key);
    await button("Continue");
    await reconnect;
    assert.deepEqual(await snapshot(), {
      account: "new",
      otherUnchanged: true,
      retained: true,
      sharesTyping: false,
    });
    await checkEvents(2, renewed.id);
    await p.waitForFunction(() => window.recovered());
    assert.equal(await p.evaluate(() => window.openCount), 2);
    let lost = 0,
      replayed = 0;
    for (const cancel of [true, false]) {
      const release = Promise.withResolvers();
      await p.route("**/v1/session", async (route) => {
        await release.promise;
        await route.continue();
      });
      const changing = p.evaluate(
        (key) =>
          window.rejoin(key).then(
            () => true,
            () => false,
          ),
        owner,
      );
      await button("Continue");
      await p.waitForFunction(() => window.verifying());
      if (cancel) {
        await p.evaluate(() => window.stopSync());
      } else {
        await p.route("**/v1/projects/**/events", async (route) => {
          if (route.request().method() !== "POST") return route.continue();
          const sender = (await route.request().allHeaders()).authorization;
          if (sender === "Bearer " + renewed.key) {
            lost++;
            await route.fetch();
            return route.abort();
          }
          if (sender === "Bearer " + owner) replayed++;
          return route.continue();
        });
        await p.evaluate(() => window.editTask("during"));
        await checkEvents(3, renewed.id);
      }
      release.resolve();
      assert.equal(await changing, !cancel);
      assert.equal(await p.evaluate(() => window.verifying()), false);
      await p.unroute("**/v1/session");
      if (cancel) {
        assert.equal((await snapshot()).account, "new");
        await p.evaluate(() => {
          window.startOriginal();
          return window.original.then(() => true);
        });
      }
    }
    await p.waitForFunction(() => window.recovered(3));
    assert(lost > 0 && replayed > 0);
    await checkEvents(3, renewed.id);
    assert.equal((await snapshot()).account, "original");
    for (const body of ["first", "next", "during"]) {
      const digest = createHash("sha256").update(body).digest("hex");
      const response = await fetch(
        url + "/v1/projects/" + kitchen.id + "/files/" + digest,
        { headers: { authorization: "Bearer " + owner } },
      );
      assert.equal(await response.text(), body);
    }
    await p.evaluate(() => {
      window.failOpen = true;
    });
    await row.click();
    await p.getByText("Choose another folder").waitFor();
    await p.evaluate(() => window.redraw(true));
    await p.getByText("/work/Alternate").waitFor();
    await p.getByText("2 folders").waitFor();
    await button("Choose another folder");
    await p.getByLabel("Local checkout").waitFor();
    console.log(
      "Account choice, offline retry, project isolation, queued uploads and key rotation passed.",
    );

    await p.evaluate(() => window.closeClients());
  }),
);
