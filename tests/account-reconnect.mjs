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
    await prompt.getByRole("checkbox", { name: /Bakery/ }).check();
    await button("Keep current sign-ins");
    await p.waitForFunction(() => window.openCount === 1);
    assert.equal((await snapshot()).account, "original");
    assert((await snapshot()).otherUnchanged);
    await p.evaluate(() => window.pendingUpgrade());
    await row.click();
    await p
      .getByRole("button", { name: "Keep project sign-in", exact: true })
      .waitFor();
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
    const group = await _open();
    const prior = await call("keys", { label: "Prior key" });
    const issued = await call("keys", { label: "Renewed" });
    const projects = [];
    for (const [name, flags] of [
      ["Kitchen Studio", {}],
      ["Sound", { full: true }],
      ["Trailers", { closed: true }],
      ["Private", { different: owner }],
      ["Archive", { paused: true }],
      ["Other server", { foreign: true }],
      ["Lighting", {}],
      ["Music", {}],
    ])
      projects.push({ ...(await call("projects", { name })), ...flags });
    await group.route("**/v1/projects/**", blocked);
    await group.evaluate((args) => window.setup(args), {
      url,
      owner: prior.key,
      key: issued.key,
      projects,
      group: true,
    });
    const reconnectButton = group.getByRole("button", {
      name: "Reconnect project",
    });
    await reconnectButton.waitFor();
    await group.evaluate(() => window.prepareGroup());
    await call("keys/" + prior.id, undefined, "DELETE");
    await group.unroute("**/v1/projects/**", blocked);
    await group.evaluate(() => {
      window.remote = "https://example.test/other.git";
    });
    await reconnectButton.click();
    await group.getByRole("button", { name: "Use server sign-in" }).click();
    await group.getByText(/Git address.*does not match/).waitFor();
    assert.match(
      await group.evaluate(() => window.tryJob()),
      /Wait for the new sign-in/,
    );
    assert(!/Project shared/.test(await group.locator("body").innerText()));
    await group.getByRole("button", { name: "Cancel" }).click();
    await group.evaluate(() => {
      window.remote = "";
    });
    const confirmGroup = group.getByRole("dialog", {
      name: "Choose a sign-in for Kitchen Studio",
    });
    const check = (name) =>
      confirmGroup.getByRole("checkbox", { name: new RegExp(name) });
    await reconnectButton.click();
    await confirmGroup.waitFor();
    assert.equal(
      await confirmGroup.getByRole("checkbox").count(),
      4,
      await confirmGroup.innerText(),
    );
    assert.equal(await confirmGroup.locator("input:checked").count(), 0);
    for (const name of ["Private", "Archive", "Other server"])
      assert.equal(await check(name).count(), 0);
    await check("Trailers").check();
    await confirmGroup.getByRole("button", { name: "Cancel" }).click();
    const snapshotGroup = () => group.evaluate(() => window.checkGroup());
    assert(
      (await snapshotGroup()).every((value) =>
        ["unchanged", "paused"].includes(value),
      ),
    );
    await reconnectButton.click();
    for (const name of ["Sound", "Trailers", "Lighting"])
      await check(name).check();
    const disclosure = await group.locator("body").innerText();
    for (const secret of [prior.key, issued.key, owner])
      assert(!disclosure.includes(secret));
    await group.setViewportSize({ width: 1150, height: 840 });
    await group.screenshot({ path: ".context/screens/related-sign-in.png" });
    await group.setViewportSize({ width: 390, height: 780 });
    assert(await confirmGroup.evaluate((e) => e.scrollWidth <= e.clientWidth));
    await group.screenshot({
      path: ".context/screens/related-sign-in-small.png",
    });
    let forwarded = 0;
    await group.route("**" + projects[6].path + "/v1/session", (route) => {
      forwarded++;
      return route.abort();
    });
    await group.route(
      "**" + projects[6].path + "/v1/instance",
      async (route) => {
        assert(!(await route.request().allHeaders()).authorization);
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), instance: crypto.randomUUID() },
        });
      },
    );
    await confirmGroup
      .getByRole("button", { name: "Use server sign-in" })
      .click();
    await group.waitForFunction(() => window.openCount === 1);
    const notice = await group.evaluate(() => window.lastNotice);
    assert.match(
      notice,
      /Sound switched and can sync, but the sign-in was not saved/,
    );
    assert.match(notice, /Lighting skipped. Server identity changed/);
    assert.equal(forwarded, 0);
    assert.deepEqual(await snapshotGroup(), [
      "updated",
      "updated",
      "updated",
      "unchanged",
      "paused",
      "unchanged",
      "unchanged",
      "unchanged",
    ]);
    const history = async (i) =>
      (await call("projects/" + projects[i].id + "/events?after=0")).events;
    for (let i = 2; i < projects.length; i++)
      assert.equal((await history(i)).length, 0);
    await group.evaluate(() => window.resume(2));
    for (const index of [0, 1, 2]) {
      for (
        let attempt = 0;
        attempt < 50 && !(await history(index)).length;
        attempt++
      )
        await new Promise((r) => setTimeout(r, 80));
      const log = await history(index);
      assert.equal(log.length, 1);
      assert.equal(log[0].keyId, issued.id);
      assert.equal(log[0].payload.body, "revision-" + index);
      const hash = (i) =>
        createHash("sha256")
          .update("revision-" + i)
          .digest("hex");
      for (const n of [index, (index + 1) % 3]) {
        const file = await fetch(
          url + "/v1/projects/" + projects[index].id + "/files/" + hash(n),
          { headers: { authorization: "Bearer " + owner } },
        );
        assert.equal(file.status, n === index ? 200 : 404);
        if (file.ok) assert.equal(await file.text(), "revision-" + index);
      }
    }
    await group.evaluate(() => window.closeClients());
    const full = await _open();
    await full.evaluate((args) => window.setup(args), {
      url,
      owner,
      key: issued.key,
      projects: [{ ...projects[6], full: true }, projects[7]],
      group: true,
    });
    await full.route("**/v1/projects/**", blocked);
    await full.evaluate(() => window.prepareGroup());
    await full.getByRole("button", { name: "Reconnect project" }).click();
    await full.getByRole("checkbox", { name: /Music/ }).check();
    await full.getByRole("button", { name: "Use server sign-in" }).click();
    await full
      .getByText(
        /Lighting switched and can sync.*Other projects were not changed/,
      )
      .waitFor();
    assert.deepEqual(await full.evaluate(() => window.checkGroup()), [
      "updated",
      "unchanged",
    ]);
    await full.evaluate(() => window.closeClients());
    console.log(
      "Explicit multi-project sign-in retained distinct queues, dormant projects and isolated memberships.",
    );
  }),
);
