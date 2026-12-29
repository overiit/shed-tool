import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", async (second, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    const api = async (path, data) => {
      const response = await fetch(new URL(path, url), {
        method: data ? "POST" : "GET",
        headers: { authorization: "Bearer " + key },
        body: JSON.stringify(data),
      });
      assert(response.ok);
      return response.json();
    };
    await api("v1/projects", { name: "Studio" });
    const target = await api("v1/projects", {
      name: "Kitchen Garden",
      repo: "https://example.org/studio/kitchen.git",
    });
    const make = async (label) => {
      const { code } = await api(target.path + "/v1/invites", { label });
      return new URL(target.path, url).href + "#invite=" + code;
    };
    const page = await open(() => {
      window.firstRun = true;
    });
    const btn = (p, name) =>
      p.getByRole("button", { name, exact: true }).click();
    const field = (p, name) => p.getByLabel(name, { exact: true });
    const screen = async (p, name) => {
      const text = await p.locator("body").innerText();
      for (const secret of [key, ...secrets]) assert(!text.includes(secret));
      assert(
        await p
          .locator("dialog[open]")
          .evaluate((el) => el.clientWidth >= el.scrollWidth),
      );
      await p.screenshot({ path: ".context/screens/" + name + ".png" });
    };
    const link = await make("Gardener");
    const secrets = [link.split("#invite=")[1]];
    let attempts = 0;
    let claim;
    let lostKey;
    await page.route("**/v1/join", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      attempts++;
      const data = route.request().postDataJSON();
      assert.equal(
        route.request().url(),
        new URL(target.path + "/v1/join", url).href,
      );
      if (attempts === 1) {
        assert.match(data.claim, /^[a-f0-9]{64}$/);
        claim = data.claim;
        const response = await route.fetch({ maxRedirects: 0 });
        assert(response.ok());
        lostKey = (await response.json()).key;
        secrets.push(lostKey, claim);
        await route.abort();
      } else {
        assert(data.claim === claim);
        await route.continue();
      }
    });
    await field(page, "Team invitation link").fill(link);
    await btn(page, "Join team");
    await field(page, "Nickname").fill("Alex");
    await page.getByText(/Members can view and update every project/).waitFor();
    await screen(page, "invite-scope");
    await page.route("**/v1/join", (r) => r.abort(), { times: 1 });
    await btn(page, "Accept invitation");
    await page
      .getByText("No confirmation came back.", { exact: false })
      .waitFor();
    assert.equal((await api("v1/keys")).length, 0);
    await page.evaluate(() => {
      window.originalNow = Date.now;
      Date.now = () => window.originalNow() + 9 * 60000;
    });
    await btn(page, "Retry invitation");
    await page
      .getByText("No confirmation came back.", { exact: false })
      .waitFor();
    await screen(page, "invitation-recovery");
    await page.evaluate(() => {
      Date.now = () => window.originalNow() + 12 * 60000;
    });
    assert.equal((await api("v1/keys")).length, 1);
    await second.getByTitle("Server projects", { exact: true }).click();
    await field(second, "Server address").fill(link);
    await field(second, "Nickname").fill("Kim");
    await btn(second, "Accept invitation");
    await second
      .getByText("Ask the owner for a new link.", { exact: false })
      .waitFor();
    await second.setViewportSize({ width: 460, height: 815 });
    await screen(second, "invitation-unavailable");
    assert.equal((await api("v1/keys")).length, 1);
    for (const status of [401, 403, 502]) {
      await page.route(
        "**/v1/join",
        (r) => {
          assert(r.request().postDataJSON().claim === claim);
          return r.fulfill({ status, json: { error: "untrusted gateway" } });
        },
        { times: 1 },
      );
      await btn(page, "Retry invitation");
      await page
        .getByText("HTTP " + status + " without Shed headers", { exact: false })
        .waitFor();
    }
    await page.route("**/v1/projects?view=directory", (r) => r.abort(), {
      times: 1,
    });
    await btn(page, "Retry invitation");
    await page.getByText(/Invitation accepted\. Retry/).waitFor();
    await page.evaluate(() => {
      Date.now = window.originalNow;
    });
    await btn(page, "Retry connection");
    await page
      .getByRole("heading", { name: "Join " + target.name, exact: true })
      .waitFor();
    await field(page, "Download using").waitFor();
    assert.equal(attempts, 2);
    assert.equal((await api("v1/keys")).length, 1);
    assert(
      !(await page.evaluate(
        (token) =>
          [sessionStorage, localStorage].some((storage) =>
            JSON.stringify(storage).includes(token),
          ),
        claim,
      )),
    );
    await screen(page, "invitation-destination");
    await page.keyboard.press("Escape");
    const spare = await make("Guest");
    await field(page, "Team invitation link").fill(spare);
    await btn(page, "Join team");
    for (const [pattern, status, text] of [
      ["**/v1/version", 401, "Access blocked (HTTP 401)"],
      ["**/v1/projects?view=directory", 401, "HTTP 401 without Shed headers"],
      ["**/v1/projects?view=directory", 403, "HTTP 403 without Shed headers"],
    ]) {
      await page.route(
        pattern,
        (r) => r.fulfill({ status, json: { error: "untrusted gateway" } }),
        { times: 1 },
      );
      await btn(page, "Continue");
      await page.getByText(text, { exact: false }).waitFor();
      assert.equal(attempts, 2);
    }
    await btn(page, "Continue");
    await field(page, "Download using").waitFor();
    assert.equal(attempts, 2);
    assert.equal((await api(target.path + "/v1/invites")).length, 1);
    await page.keyboard.press("Escape");
    const [member] = await api("v1/keys");
    assert(
      (
        await fetch(new URL("v1/keys/" + member.id, url), {
          method: "DELETE",
          headers: { authorization: "Bearer " + key },
        })
      ).ok,
    );
    await page.unroute("**/v1/join");
    await field(page, "Team invitation link").fill(spare);
    await btn(page, "Join team");
    await btn(page, "Continue");
    await field(page, "Download using").waitFor();
    assert.equal((await api(target.path + "/v1/invites")).length, 0);
    assert.equal((await api("v1/keys")).length, 1);
    const fresh = await make("Chef");
    secrets.push(fresh.split("#invite=")[1]);
    await btn(second, "Use another invitation");
    await field(second, "New invitation link").fill(fresh);
    await btn(second, "Check link");
    assert.equal(await field(second, "Nickname").inputValue(), "Kim");
    await second.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, slot) {
        if (slot === "shed.hosts.v1") {
          IDBObjectStore.prototype.put = put;
          throw new DOMException(
            "Simulated storage error",
            "QuotaExceededError",
          );
        }
        return put.apply(this, arguments);
      };
    });
    await btn(second, "Accept invitation");
    await second.getByText(/Could not save your sign-in/).waitFor();
    let reposts = 0;
    await second.route("**/v1/join", (r) => {
      reposts++;
      return r.abort();
    });
    await btn(second, "Retry connection");
    await second.getByText(/Matching project found/).waitFor();
    assert.equal(reposts, 0);
    await second
      .getByRole("heading", { name: "Join " + target.name, exact: true })
      .waitFor();
    await btn(second, "Link and open");
    await second.locator("dialog[open]").waitFor({ state: "hidden" });
    await second.setViewportSize({ width: 1180, height: 840 });
    await second
      .locator(".currentProject small")
      .filter({ hasText: new URL(url).host })
      .waitFor();
    assert.equal((await api("v1/keys")).length, 2);
    console.log(
      "Lost response, duplicate invitation, directory retry and replacement passed for two independent clients",
    );
  }),
);
