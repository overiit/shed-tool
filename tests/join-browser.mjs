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
          await p.getByText("Sasha / Member").waitFor();
          assert.equal(
            await p.getByTitle("Invite to Kitchen Studio").count(),
            0,
          );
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
        const notice = p.locator(".connectedProject");
        await notice.getByText(/Kitchen Studio is shared/).waitFor();
        await snap(owner ? "owner-connected" : "member-connected");
        if (owner) {
          await notice
            .getByRole("button", { name: "Invite to server" })
            .click();
          await label("Member label").waitFor();
          await p.keyboard.press("Escape");
          await p.setViewportSize({ width: 490, height: 720 });
          assert(
            await notice.evaluate((el) => el.scrollWidth <= el.clientWidth),
          );
          await notice.getByTitle("Dismiss connection notice").click();
          await p.setViewportSize({ width: 1440, height: 940 });
        } else {
          await notice.getByRole("button", { name: "View team work" }).click();
        }
        await notice.waitFor({ state: "hidden" });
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
    await inviteFromDirectory(open, url, key);
  }),
);

async function inviteFromDirectory(open, url, key) {
  const admin = await open();
  const btn = (p, name) => p.getByRole("button", { name, exact: true }).click();
  const background = [];
  admin.on("request", (r) => {
    if (/\/(events|presence|files)(?:[/?]|$)/.test(r.url()))
      background.push(r.method());
  });
  await admin.getByTitle("Server projects", { exact: true }).click();
  await admin.getByLabel("Server address").fill(url);
  await btn(admin, "API key");
  await admin.getByLabel("API key", { exact: true }).fill(key);
  await admin.getByLabel("Nickname").fill("Alex");
  await btn(admin, "Connect server");
  await admin.route("**/v1/session", (route) => route.abort(), { times: 1 });
  await admin.getByTitle("Invite to Kitchen Studio").click();
  await btn(admin, "Retry verification");
  await admin.getByLabel("Member label").fill("Level designer");
  await admin.screenshot({ path: ".context/screens/directory-invite.png" });
  await admin.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw Error("Denied");
        },
      },
      configurable: true,
    }),
  );
  let release;
  const pending = new Promise((r) => (release = r));
  await admin.route("**/v1/invites", async (route) => {
    await pending;
    await route.continue();
  });
  await btn(admin, "Create invitation");
  await admin.getByText("Please wait...", { exact: true }).waitFor();
  assert(await admin.locator(".backToProjects").isDisabled());
  assert(
    await admin.getByText("This computer", { exact: true }).last().isDisabled(),
  );
  await admin.keyboard.press("Escape");
  assert(await admin.locator(".inviteMember").isVisible());
  release();
  await btn(admin, "Copy invitation link");
  const link = await admin
    .getByLabel("Invitation link", { exact: true })
    .inputValue();
  assert(
    link.startsWith(new URL(url).origin + "/p/") && link.includes("#invite="),
  );
  await admin.keyboard.press("Escape");
  assert(await admin.locator(".backToProjects").isDisabled());
  await btn(admin, "Done");
  await admin.locator(".backToProjects").click();
  await admin.getByTitle("Invite to Kitchen Studio").waitFor();
  assert.deepEqual(background, []);
  assert.equal(
    await admin.evaluate(() => JSON.parse(localStorage.projects).length),
    1,
  );
  await admin.close();
  const reviewer = await open();
  await reviewer.getByTitle("Server projects", { exact: true }).click();
  await reviewer.getByLabel("Server address").fill(link);
  await reviewer.getByLabel("Nickname").fill("Kim");
  await btn(reviewer, "Accept invitation");
  await reviewer.getByText(/Matching project found/).waitFor();
  await btn(reviewer, "Link and open");
  await reviewer.locator(".navscroll").getByText("Tasks").first().click();
  await reviewer
    .locator(".taskCard")
    .filter({ hasText: "Check reflections" })
    .waitFor();
  assert.equal(await reviewer.locator(".taskCard").count(), 2);
}
