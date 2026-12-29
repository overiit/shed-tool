import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

mkdirSync(".context/screens", { recursive: true });
await browserFixture("saved-server", async (p, open, origin) =>
  withServer(origin, async ({ url, key }) =>
    withServer(origin, async (other) => {
      const server = new URL(url).origin;
      const title = (name) => p.getByTitle(name, { exact: true }).click();
      const label = (name) => p.getByLabel(name, { exact: true });
      const button = (name) => p.getByRole("button", { name, exact: true });
      const click = (name) => button(name).click();
      const close = async () => {
        await p.keyboard.press("Escape");
        await p.locator("dialog[open]").waitFor({ state: "hidden" });
      };
      const snap = (name) =>
        p.screenshot({ path: ".context/screens/" + name + ".png" });
      const admin = async (path, method) => {
        const result = await fetch(new URL("v1/" + path, url), {
          method,
          headers: { authorization: "Bearer " + key },
          body:
            method === "POST"
              ? JSON.stringify({ label: "Reviewer" })
              : undefined,
        });
        assert(result.ok);
        return result.json();
      };
      const invite = async () =>
        server + "#invite=" + (await admin("invites", "POST")).code;
      let leaks = 0,
        uses = 0,
        joins = 0;
      p.on("request", (r) => {
        if (r.method() === "POST" && r.url().endsWith("/v1/join")) joins++;
        if (!r.headers().authorization) return;
        const path = new URL(r.url());
        if (
          path.origin !== server ||
          !/^\/v1\/projects(?:\/[0-9a-f-]{36}\/bundle)?$/.test(path.pathname)
        )
          leaks++;
        uses++;
      });
      const reopen = async () => {
        await close();
        await title("Server projects");
        await title("Edit connection");
      };
      await p.setViewportSize({ width: 1030, height: 730 });
      await title("Server projects");
      await label("Server address").fill(await invite());
      await label("Nickname").fill("Kim");
      await click("Accept invitation");
      await button("Link and open").waitFor();
      await reopen();
      assert(await button("Save nickname").isDisabled());
      assert.equal(await p.locator("dialog input[type=password]").count(), 0);
      await label("Nickname").fill("Robin");
      await p.mouse.move(0, 0);
      await snap("saved-sign-in");
      const baseline = uses;
      await p.route("**/v1/version", (route) =>
        route.fulfill({ status: 401, body: "Unauthorized" }),
      );
      await click("Save nickname");
      await p
        .getByRole("alert")
        .filter({ hasText: "Access blocked" })
        .waitFor();
      assert.equal(uses, baseline);
      await p.unroute("**/v1/version");
      await click("Save nickname");
      await p.getByTitle("Edit connection", { exact: true }).waitFor();
      assert.equal(joins, 1);
      await reopen();
      assert.equal(await label("Nickname").inputValue(), "Robin");
      assert(!(await p.evaluate(() => window.signInExposed())));
      const route = "**/v1/projects?view=directory";
      await p.route(
        route,
        async (request) => {
          await p.evaluate(() => window.changeSavedName("Rory"));
          await request.continue();
        },
        { times: 1 },
      );
      await label("Nickname").fill("Other");
      await click("Save nickname");
      await p.getByText(/Your saved sign-in changed/).waitFor();
      await reopen();
      assert.equal(await label("Nickname").inputValue(), "Rory");
      await label("Server address").fill(other.url);
      assert.equal(await button("Saved sign-in").count(), 0);
      assert.equal((await label("API key").inputValue()).length, 0);
      assert(await button("Connect server").isDisabled());
      await label("Server address").fill(server + "/other");
      assert.equal(await button("Saved sign-in").count(), 0);
      await label("API key").fill("temporary");
      await label("Server address").fill(server);
      assert.equal((await label("API key").inputValue()).length, 0);
      await click("Cancel");
      await close();
      await p.route(route, (r) => r.fulfill({ status: 401, body: "Gate" }));
      await p.keyboard.press("Control+Shift+o");
      await p.getByText(/proxy unavailable/).waitFor();
      assert.equal(await p.getByText("Sign in again").count(), 0);
      await p.unroute(route);
      const [member] = await admin("keys");
      await admin("keys/" + member.id, "DELETE");
      await click("Retry servers");
      await p.getByText("Sign-in rejected").waitFor();
      await p.mouse.move(0, 0);
      await snap("saved-sign-in-rejected");
      const last = uses;
      await p.getByText("Sign in again").click();
      await label("Invitation code").waitFor();
      assert.equal(uses, last);
      assert.equal(await label("Nickname").inputValue(), "Rory");
      const link = await invite();
      await label("Server address").fill(link);
      await p.evaluate(() => window.changeSavedName("Taylor"));
      await click("Continue");
      await p.getByText(/Your saved sign-in changed/).waitFor();
      assert.equal(joins, 1);
      await close();
      await p.keyboard.press("Control+Shift+o");
      await p.getByText("Sign in again").click();
      await label("Server address").fill(link);
      await click("Continue");
      await button("Link and open").waitFor();
      await reopen();
      assert.equal(await label("Nickname").inputValue(), "Taylor");
      await close();
      const [replacement] = await admin("keys");
      await admin("keys/" + replacement.id, "DELETE");
      await p.keyboard.press("Control+Shift+o");
      await p.getByText("Sign in again").click();
      await click("API key");
      const manual = await admin("keys", "POST");
      await label("API key").fill(manual.key);
      await click("Connect server");
      await title("Edit connection");
      await label("Nickname").fill("Kai");
      await p.route("**/v1/version", (r) => r.abort(), { times: 1 });
      await click("Save nickname");
      await p.getByRole("alert").waitFor();
      assert.equal(
        await button("Saved sign-in").getAttribute("aria-pressed"),
        "true",
      );
      assert(!(await p.evaluate(() => window.signInExposed())));
      await click("Cancel");
      await title("Edit connection");
      await button("Saved sign-in").waitFor();
      await label("Nickname").fill("Kai");
      await click("Save nickname");
      await title("Edit connection");
      assert.equal(await label("Nickname").inputValue(), "Kai");
      assert.equal(joins, 2);
      assert.equal(leaks, 0);
      console.log(
        "Saved sign-in, invitation recovery, proxy and server isolation passed.",
      );
    }),
  ),
);
