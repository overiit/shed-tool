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
        if (owner) {
          await btn("Settings");
          await btn("Team sync");
          await p.getByText("Local project", { exact: true }).waitFor();
          assert.equal(await p.locator("dialog input").count(), 0);
          await p.mouse.move(0, 0);
          await snap("settings-local");
          await btn("Open Server projects");
        } else {
          await p.locator("aside").getByText("Team work").first().click();
          await p.getByRole("dialog", { name: "Server projects" }).waitFor();
          await p.keyboard.press("Escape");
          await btn("Share");
        }
        await p.getByRole("dialog", { name: "Server projects" }).waitFor();
        assert.equal(await p.locator(".projectBrowser").count(), 1);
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
            await label("Local checkout").textContent(),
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
          assert.equal(
            await p
              .getByRole("button", { name: "Advanced connection", exact: true })
              .count(),
            0,
          );
          await p.getByTitle("Edit connection").waitFor();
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
    await recoverSettings(a, key);
    assert.deepEqual(await a.evaluate(() => window.unknown || []), []);
    const old = await open(() => {
      window.oldOffline = true;
    });
    for (const name of ["Settings", "Team sync"])
      await old.getByRole("button", { name, exact: true }).click();
    await old.getByText(/no saved project ID/).waitFor();
    assert.equal(await old.locator("dialog input").count(), 0);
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
  await admin.getByText("How can another computer connect?").click();
  await admin.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async (value) => { window.copied = value; } },
  }));
  await btn(admin, "Copy private network command");
  assert.equal(await admin.evaluate(() => window.copied), "tailscale serve http://127.0.0.1:" + new URL(url).port);
  await btn(admin, "Own domain");
  await admin.getByText(/trusted HTTPS reverse proxy/).waitFor();
  await admin.getByText("How can another computer connect?").click();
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

async function recoverSettings(page, key) {
  const btn = (name) => page.getByRole("button", { name, exact: true }).click();
  const leave = async () => {
    await btn("Disconnect");
    await btn("Confirm disconnect");
    await page.getByText("Sync is paused", { exact: true }).waitFor();
  };
  await btn("Settings");
  await btn("Team sync");
  await page.getByText("Nickname and presence").click();
  const nickname = page.getByLabel("Nickname", { exact: true });
  await nickname.fill("Alix Team");
  await btn("Save profile");
  await page.getByText("Alix Team (you)").waitFor();
  await leave();
  await page.locator(".toast").waitFor({ state: "hidden" });
  await page.screenshot({ path: ".context/screens/settings-paused.png" });
  const missing = "**/v1/projects?view=directory";
  await page.route(missing, (r) =>
    r.fulfill({
      status: 404,
      headers: { "access-control-allow-origin": new URL(page.url()).origin },
      json: { error: "Directory unavailable." },
    }),
  );
  const noDirectory = page.waitForResponse(
    (r) =>
      r.url().endsWith("/v1/projects?view=directory") && r.status() === 404,
  );
  await btn("Open Server projects");
  await noDirectory;
  await page.locator(".serverDirectory [role=alert]").first().waitFor();
  await btn("Open sync settings");
  const advanced = page.getByText("Reconnect without a project list");
  await advanced.click();
  assert.equal(await page.getByLabel("Server address").count(), 0);
  const input = page.getByLabel("API key", { exact: true });
  await input.fill(key);
  await nickname.fill("Alix");
  let requests = 0;
  const track = (req) => {
    if (req.url().endsWith("/v1/session")) requests++;
  };
  page.on("request", track);
  await btn("Review sign-in");
  await page.getByText(/Switching sends pending changes/).waitFor();
  for (const name of ["Open Server projects", "Checking..."])
    assert(
      await page
        .getByRole("button", { name, exact: true, includeHidden: true })
        .isDisabled(),
    );
  await btn("Cancel");
  assert.equal(requests, 0);
  await advanced.click();
  await advanced.click();
  await page.waitForFunction(
    () => document.querySelector("dialog input[type=password]")?.value === "",
  );
  await input.fill("wrong-key-for-test-profile");
  await btn("Review sign-in");
  await btn("Continue");
  await page.getByText(/Invalid or revoked key/).waitFor();
  await page.route(
    "**/v1/session",
    async (r) => {
      const response = await r.fetch();
      const state = await response.json();
      state.project.id = "11111111-1111-4111-8111-111111111111";
      await r.fulfill({ response, json: state });
    },
    { times: 1 },
  );
  await input.fill(key);
  await btn("Review sign-in");
  await btn("Continue");
  await page.getByText(/Server identity does not match/).waitFor();
  await page.getByText("Sync is paused", { exact: true }).waitFor();
  await btn("Review sign-in");
  await btn("Continue");
  await page.getByText("Alix (you)").waitFor();
  assert(requests > 0);
  page.off("request", track);
  await page.unroute(missing);
  await leave();
  await btn("Open Server projects");
  await page
    .locator(".serverProject")
    .filter({ hasText: "Choose folder" })
    .click();
  await page
    .locator(".folderMatches .serverProject")
    .filter({ hasText: "Reconnect" })
    .click();
  await btn("Continue");
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  await page.locator(".navscroll").getByText("Tasks").first().click();
  await page
    .locator(".taskCard")
    .filter({ hasText: "Check reflections" })
    .waitFor();
  assert.equal(await page.locator(".taskCard").count(), 2);
}
