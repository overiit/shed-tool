import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", async (a, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    const member = await fetch(new URL("v1/keys", url), {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: JSON.stringify({ label: "Contributor" }),
    }).then((r) => r.json());
    assert.ok(member.key);
    for (const p of [
      a,
      await open(() => {
        window.ssh = true;
      }),
    ]) {
      const owner = p === a;
      const btn = (name) =>
        p.getByRole("button", { name, exact: true }).click();
      const label = (name) => p.getByLabel(name, { exact: true });
      const snap = (name) =>
        p.screenshot({ path: ".context/screens/" + name + ".png" });
      const task = async (name) => {
        await btn("New task");
        await label("Title").fill(name);
        await btn("Save");
        await p.locator(".taskCard").filter({ hasText: name }).waitFor();
      };
      try {
        await p.locator(".navscroll").getByText("Tasks").first().click();
        await task("Local only");
        await p.getByTitle("Server projects", { exact: true }).click();
        await label("Server address").fill(url);
        await btn("API key");
        await label("API key").fill(owner ? key : member.key);
        await label("Nickname").fill(owner ? "Alix" : "Sasha");
        await btn("Connect server");
        if (owner) {
          await p.getByText("Share with server", { exact: true }).waitFor();
          await snap("empty-directory");
          await btn("Share with server");
          await label("Project name").fill("Kitchen Studio");
          await p
            .getByText("https://example.org/studio/kitchen.git", {
              exact: true,
            })
            .waitFor();
          await btn("Share project");
        } else {
          await p
            .locator(".serverProject")
            .filter({ hasText: "Link project" })
            .click();
          await p.getByText(/Your local project keeps its chats/).waitFor();
          await p.getByText(/Matching project found/).waitFor();
          assert.equal(
            await label("Local checkout").inputValue(),
            "/studio/kitchen",
          );
          await snap("folder-link");
          await btn("Link and open");
        }
        await p.locator("dialog[open]").waitFor({ state: "hidden" });
        await p.locator(".navscroll").getByText("Tasks").first().click();
        if (owner) await task("Test the counter");
        await p
          .locator(".taskCard")
          .filter({ hasText: "Test the counter" })
          .waitFor();
        assert.equal(await p.locator(".taskCard").count(), 1);
        if (!owner) {
          await task("Check reflections");
          await a
            .locator(".taskCard")
            .filter({ hasText: "Check reflections" })
            .waitFor();
          assert.equal(await a.locator(".taskCard").count(), 2);
          assert.equal(await p.locator(".taskCard").count(), 2);
          await p.keyboard.press("Control+Shift+o");
          const find = label("Find recent projects");
          await find.fill("local");
          await find.press("Enter");
          await p
            .locator(".currentProject small")
            .filter({ hasText: "This computer" })
            .waitFor();
          await p.locator(".navscroll").getByText("Tasks").first().click();
          await p
            .locator(".taskCard")
            .filter({ hasText: "Local only" })
            .waitFor();
          assert.equal(await p.locator(".taskCard").count(), 1);
          const revoked = await fetch(new URL("v1/keys/" + member.id, url), {
            method: "DELETE",
            headers: { authorization: "Bearer " + key },
          });
          assert.ok(revoked.ok);
          await p.getByTitle("Server projects", { exact: true }).click();
          await p.locator(".serverDirectory [role=alert]").first().waitFor();
          await p
            .getByRole("button", { name: "Advanced connection", exact: true })
            .waitFor();
        }
        assert.deepEqual(await p.evaluate(() => window.unknown || []), []);
      } catch (e) {
        console.error(
          (await p.locator("body").innerText())
            .replaceAll(key, "xxx")
            .replaceAll(member.key, "xxx")
            .slice(-900),
        );
        throw e;
      }
    }
  }),
);
