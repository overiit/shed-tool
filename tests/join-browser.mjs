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
        if (owner)
          await p.evaluate(() => {
            window.queryRemote = () => {
              throw Error("Git unavailable");
            };
          });
        else
          await p.evaluate(() => {
            window.queryRemote = () =>
              new Promise((resolve) => {
                window.finish = () => {
                  window.queryRemote = () => ({
                    choices: [
                      "https://example.org/studio/fork.git",
                      "ssh://git@example.org/studio/kitchen.git",
                    ],
                  });
                  resolve({
                    choices: [
                      "https://example.org/studio/fork.git",
                      "ssh://git@example.org/studio/kitchen.git",
                    ],
                  });
                };
              });
          });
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
          await p.getByText("Retry check", { exact: true }).waitFor();
          assert.equal(
            await p.getByText("Share with server", { exact: true }).count(),
            0,
          );
          await snap("share-check");
          await p.evaluate(() => {
            window.queryRemote = () => "";
          });
          await btn("Retry check");
          await btn("Share with server");
          await p.getByText(/No Git remote. Files stay here/).waitFor();
          await p.evaluate(() => {
            window.queryRemote = () => ({ choices: [] });
          });
          await btn("Share project");
          const choice = label("Git address for teammates");
          await choice.selectOption({ label: "Share without a Git address" });
          await btn("Share with server");
          await p.evaluate(() => {
            window.queryRemote = () => ({
              choices: [
                "https://example.org/studio/kitchen.git",
                "https://example.org/tools.git",
              ],
            });
          });
          await btn("Share project");
          await p.getByText(/Git address changed/).waitFor();
          await p.getByText("Share with server", { exact: true }).waitFor();
          assert(
            await p
              .getByRole("button", { name: "Share with server", exact: true })
              .isDisabled(),
          );
          await choice.selectOption("https://example.org/studio/kitchen.git");
          await snap("remote-choice");
          await btn("Share with server");
          await label("Project name").fill("Kitchen Studio");
          await p
            .getByText("https://example.org/studio/kitchen.git", {
              exact: true,
            })
            .waitFor();
          await p.evaluate(() => {
            window.failOpen = true;
          });
          await btn("Share project");
          await p.getByText(/Folder unavailable/).waitFor();
          await p.getByText(/Shared on the server. This folder/).waitFor();
          await p.getByRole("button", { name: "Finish later" }).waitFor();
          await p.evaluate(() => {
            window.queryRemote = () => "git@example.org:studio/kitchen.git";
          });
          await btn("Retry link");
        } else {
          await p.getByText("Sasha / Member").waitFor();
          assert.equal(
            await p
              .getByTitle("Invite to server, open Kitchen Studio first")
              .count(),
            0,
          );
          await p
            .locator(".serverProject")
            .filter({ hasText: "Checking folders..." })
            .click();
          await p.getByText("Checking folders...", { exact: true }).waitFor();
          assert.equal(
            await p.getByText("Download and open", { exact: true }).count(),
            0,
          );
          await p.evaluate(() => window.finish());
          await p.getByText(/Your local project keeps its chats/).waitFor();
          await p.getByText(/Matching project found/).waitFor();
          assert.equal(
            await label("Local checkout").textContent(),
            "/studio/kitchen",
          );
          await p.getByText("What else is shared?").click();
          await p.getByText(/Members see workspace names/).waitFor();
          await snap("sharing-scope");
          await p.getByText("What else is shared?").click();
          await snap("folder-link");
          await btn("Link and open");
          await p.getByText(/This folder has several Git addresses/).waitFor();
          await btn("Continue");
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
          const arrival = p.getByRole("region", {
            name: "Welcome to the team",
          });
          await arrival
            .getByRole("button", { name: /Test the counter/ })
            .waitFor();
          assert.equal(await arrival.getByText("Local only").count(), 0);
          await arrival
            .getByRole("button", { name: /Dinner lighting/ })
            .waitFor();
          await arrival
            .getByRole("button", { name: /Your first playtest/ })
            .waitFor();
          await snap("team-arrival");
          await p.setViewportSize({ width: 490, height: 720 });
          assert(
            await arrival.evaluate((el) => el.clientWidth >= el.scrollWidth),
          );
          await snap("arrival-narrow");
          await p.setViewportSize({ width: 1440, height: 940 });
          await arrival
            .getByRole("button", { name: /Test the counter/ })
            .click();
          await label("Title").waitFor();
          assert.equal(await label("Title").inputValue(), "Test the counter");
          await p.keyboard.press("Escape");
          await p.getByTitle("Back", { exact: true }).click();
          await arrival.waitFor();
          await notice.getByRole("button", { name: "View team work" }).click();
        }
        await notice.waitFor({ state: "hidden" });
        if (owner) {
          await btn("New private chat");
          const tabs = p.locator(".tabPair");
          const count = await tabs.count();
          await p.getByTitle("New chat", { exact: true }).click();
          await tabs.nth(count).waitFor();
          const visibility = p.locator(".chatVisibility strong");
          assert.equal(await visibility.innerText(), "Only you");
          await snap("private-new-tab");
          await btn("New team chat");
          await visibility.filter({ hasText: "Visible to team" }).waitFor();
        }
        await p.locator(".navscroll").getByText("Tasks").first().click();
        if (owner) {
          await task("Test the counter");
          const headers = { authorization: "Bearer " + key };
          const rows = await fetch(new URL("v1/projects", url), {
            headers,
          }).then((r) => r.json());
          const project = rows.find((p) => p.name === "Kitchen Studio");
          assert(project);
          const endpoint =
            new URL(project.path, url).href +
            "/v1/projects/" +
            project.id +
            "/events";
          for (const data of [
            {
              type: "doc",
              title: "Your first playtest",
              body: "Start by playing the saved version.",
            },
            {
              type: "handoff",
              title: "Dinner lighting",
              body: "c88ad103".repeat(5),
              branch: "lighting",
              handoffNote: "Can you read the menu?",
            },
          ]) {
            const result = await fetch(endpoint, {
              method: "POST",
              headers,
              body: JSON.stringify({
                id: crypto.randomUUID(),
                deviceId: "device-review",
                nickname: "Robin",
                branch: data.branch || "project",
                kind: "entry",
                payload: {
                  id: crypto.randomUUID(),
                  files: [],
                  updated: Date.now(),
                  ...data,
                },
              }),
            });
            assert.equal(result.status, 201);
          }
        }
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
          const find = label("Find a project");
          const selected = p.locator(
            '.checkoutSpaces button[aria-current="true"] strong',
          );
          await selected.getByText("Team", { exact: true }).waitFor();
          await find.fill("only me");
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
          await p.keyboard.press("Control+Shift+o");
          await selected.getByText("Only me", { exact: true }).waitFor();
          await p
            .locator(".chatVisibility strong")
            .getByText("Only you")
            .waitFor();
          await snap("private-space");
          await p.keyboard.press("Escape");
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
    await memberKey(a);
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
  await admin.getByTitle("Invite to server, open Kitchen Studio first").click();
  await btn(admin, "Retry verification");
  await admin.getByLabel("Member label").fill("Level designer");
  await admin.getByText(/Members can view and update every project/).waitFor();
  await admin.getByText("Opens Kitchen Studio first.").waitFor();
  assert(
    await admin
      .getByRole("button", { name: "Create invitation", exact: true })
      .isDisabled(),
  );
  await admin.screenshot({ path: ".context/screens/directory-invite.png" });
  const test = admin.getByRole("button", {
    name: "Test on this computer",
    exact: true,
  });
  await test.focus();
  await admin.keyboard.press("Space");
  await admin.getByText(/Only for testing here/).waitFor();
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
  await btn(admin, "Create test invitation");
  await admin.getByText("Please wait...", { exact: true }).waitFor();
  assert(await admin.locator(".backToProjects").isDisabled());
  assert(
    await admin.getByText("This computer", { exact: true }).last().isDisabled(),
  );
  await admin.keyboard.press("Escape");
  assert(await admin.locator(".inviteMember").isVisible());
  release();
  await admin
    .getByRole("button", { name: "Copy test link", exact: true })
    .waitFor();
  assert.equal(await admin.locator(".inviteMember code").count(), 0);
  assert(
    await admin
      .getByRole("button", { name: "Copy test link", exact: true })
      .evaluate((el) => el === document.activeElement),
  );
  await admin.keyboard.press("Enter");
  await admin.getByText(/Clipboard unavailable/).waitFor();
  const link = await admin
    .getByLabel("Invitation link", { exact: true })
    .inputValue();
  assert(
    link.startsWith(new URL(url).origin + "/p/") && link.includes("#invite="),
  );
  assert(
    await admin
      .getByLabel("Invitation link", { exact: true })
      .evaluate(
        (el) =>
          el === document.activeElement &&
          el.selectionStart === 0 &&
          el.selectionEnd === el.value.length,
      ),
  );
  await btn(admin, "Copy test link");
  await admin.waitForFunction(() => {
    const el = document.activeElement;
    return (
      el.getAttribute("aria-label") === "Invitation link" &&
      el.selectionStart === 0 &&
      el.selectionEnd === el.value.length
    );
  });
  await admin.getByText("Other ways to join").focus();
  await admin.keyboard.press("Enter");
  await admin.getByRole("button", { name: "Copy code", exact: true }).waitFor();
  assert(
    (await admin.locator(".inviteMember code").last().innerText()) ===
      link.split("#invite=")[1],
  );
  await admin.keyboard.press("Escape");
  assert(await admin.locator(".backToProjects").isDisabled());
  await btn(admin, "Done");
  const publicLink = await checkPublicAddress(admin, url, link, btn);
  await admin.locator(".backToProjects").click();
  await admin
    .getByTitle("Invite to server, open Kitchen Studio first")
    .waitFor();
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
  await reviewer
    .getByText(/Members can view and update every project/)
    .waitFor();
  await reviewer
    .getByText(/works only on the computer running the server/)
    .waitFor();
  await btn(reviewer, "Accept invitation");
  await reviewer.getByText(/Matching project found/).waitFor();
  await btn(reviewer, "Link and open");
  await reviewer.locator(".navscroll").getByText("Tasks").first().click();
  await reviewer
    .locator(".taskCard")
    .filter({ hasText: "Check reflections" })
    .waitFor();
  assert.equal(await reviewer.locator(".taskCard").count(), 2);
  await redeemPublicLink(await open(), url, publicLink, btn);
}

async function checkPublicAddress(admin, url, testLink, btn) {
  const path = new URL(testLink).pathname;
  const publicHost = "https://studio.example.org";
  const connected = new URL(url).origin;
  const localInstance = await fetch(connected + path + "/v1/instance");
  const instance = await localInstance.json();
  let valid = false;
  const probes = [];
  let grants = 0;
  admin.on("request", (r) => {
    if (r.method() === "POST" && r.url() === connected + path + "/v1/invites")
      grants++;
  });
  await admin.route(publicHost + "/**", async (route) => {
    const request = route.request();
    const headers = await request.allHeaders();
    assert(!headers.authorization && !headers.cookie && !headers.referer);
    assert.equal(request.method(), "GET");
    probes.push(request.url());
    await route.fulfill({
      status: 200,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers":
          "X-Shed-Version,X-Shed-Protocol,X-Shed-Min-Protocol",
        ...Object.fromEntries(
          [...localInstance.headers].filter(([key]) =>
            key.startsWith("x-shed-"),
          ),
        ),
      },
      json: valid ? instance : { instance: crypto.randomUUID() },
    });
  });
  await admin.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
      configurable: true,
    }),
  );
  const address = admin.getByLabel("Public server address", { exact: true });
  await admin.getByLabel("Member label").fill("Playtester");
  assert.equal(await address.inputValue(), "");
  await admin.getByText("How can another computer connect?").click();
  await btn(admin, "Copy private network command");
  assert.equal(
    await admin.evaluate(() => window.copied),
    "tailscale serve http://127.0.0.1:" + new URL(url).port,
  );
  assert.equal(grants, 0);
  await admin.screenshot({ path: ".context/screens/private-network.png" });
  await btn(admin, "Own domain");
  await admin.getByText(/trusted HTTPS reverse proxy/).waitFor();
  assert.equal(grants, 0);
  await admin.getByText("How can another computer connect?").click();
  await address.fill(publicHost);
  await btn(admin, "Create invitation");
  await admin.getByText(/different Shed server/).waitFor();
  assert.equal(grants, 0);
  valid = true;
  await address.press("Enter");
  await admin
    .getByRole("button", { name: "Copy invitation link", exact: true })
    .waitFor();
  assert.equal(grants, 1);
  assert.deepEqual(probes, [
    publicHost + path + "/v1/instance",
    publicHost + path + "/v1/instance",
  ]);
  assert.equal(await admin.locator(".inviteMember code").count(), 0);
  await btn(admin, "Copy invitation link");
  await admin.getByText("Invitation link copied", { exact: true }).waitFor();
  assert(
    await admin.evaluate(
      (expected) =>
        window.copied.startsWith(expected) &&
        !document.body.innerText.includes(window.copied.split("#invite=")[1]),
      publicHost + path + "#invite=",
    ),
  );
  await admin.screenshot({ path: ".context/screens/verified-invite.png" });
  await admin.setViewportSize({ width: 410, height: 790 });
  assert(
    await admin
      .locator("dialog[open]")
      .evaluate((el) => el.clientWidth >= el.scrollWidth),
  );
  await admin.screenshot({
    path: ".context/screens/verified-invite-narrow.png",
  });
  await admin.setViewportSize({ width: 1440, height: 940 });
  const publicLink = await admin.evaluate(() => window.copied);
  await admin.evaluate(() => {
    navigator.clipboard.writeText = undefined;
  });
  await btn(admin, "Copy invitation link");
  await admin.getByText(/Clipboard unavailable/).waitFor();
  assert.equal(
    await admin.getByText("Invitation link copied", { exact: true }).count(),
    0,
  );
  await btn(admin, "Done");
  return publicLink;
}

async function memberKey(page) {
  const btn = (name) => page.getByRole("button", { name, exact: true }).click();
  await btn("Settings");
  await btn("Team sync");
  await page.getByLabel("Member label").fill("Artist");
  await btn("Test on this computer");
  const mode = page.getByLabel("Access method");
  await mode.selectOption("API key");
  await mode.selectOption("Invitation");
  assert(
    await page
      .getByRole("button", { name: "Create invitation", exact: true })
      .isDisabled(),
  );
  await mode.selectOption("API key");
  await btn("Create API key");
  await page.getByText(/Save this key privately/).waitFor();
  const general = page
    .getByRole("navigation", { name: "Settings categories" })
    .getByRole("button", { name: "General", exact: true });
  assert(await general.isDisabled());
  const disconnect = page.getByRole("button", {
    name: "Disconnect",
    exact: true,
  });
  assert(await disconnect.isDisabled());
  await page.keyboard.press("Escape");
  assert(await page.locator("dialog[open]").isVisible());
  assert(
    await page
      .getByRole("button", { name: "Copy key", exact: true })
      .evaluate((el) => el === document.activeElement),
  );
  await page.getByText(/For another device, use the HTTPS address/).waitFor();
  assert.equal(await page.getByText(/Test link for this computer/).count(), 0);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {},
      configurable: true,
    }),
  );
  await btn("Copy key");
  await page.getByText(/Clipboard unavailable/).waitFor();
  assert(
    await page
      .getByLabel("Member key", { exact: true })
      .evaluate(
        (el) =>
          el === document.activeElement &&
          el.selectionStart === 0 &&
          el.selectionEnd === el.value.length,
      ),
  );
  await page
    .locator(".inviteMember")
    .getByRole("button", { name: "Done" })
    .click();
  assert.equal(await page.locator(".inviteMember code").count(), 0);
  await page.waitForFunction(() =>
    document.activeElement
      ?.closest("label")
      ?.textContent?.includes("Member label"),
  );
  assert(!(await general.isDisabled()));
  assert(!(await disconnect.isDisabled()));
}

async function recoverSettings(page, key) {
  const btn = (name) => page.getByRole("button", { name, exact: true }).click();
  const leave = async () => {
    await btn("Disconnect");
    await btn("Confirm disconnect");
    await page.getByText("Sync is paused", { exact: true }).waitFor();
  };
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

async function redeemPublicLink(page, url, link, btn) {
  const destination = new URL(link);
  const origin = new URL(page.url()).origin;
  const path = destination.pathname;
  let joined = false;
  await page.route(destination.origin + "/**", async (route) => {
    const req = route.request();
    const { pathname, search } = new URL(req.url());
    const target = pathname + search;
    assert(
      [
        path + "/v1/version",
        path + "/v1/join",
        "/v1/version",
        "/v1/projects?view=directory",
      ].includes(target),
    );
    if (pathname === path + "/v1/join") {
      assert.equal(req.method(), "POST");
      assert(!req.headers().authorization);
      joined = true;
    }
    const response = await route.fetch({
      url: new URL(target, url).href,
      maxRedirects: 0,
      headers: { ...req.headers(), origin },
    });
    assert.equal(response.headers()["access-control-allow-origin"], origin);
    await route.fulfill({ response });
  });
  await page.getByTitle("Server projects", { exact: true }).click();
  await page.getByLabel("Server address").fill(link);
  await page.getByLabel("Nickname").fill("Sky");
  await btn(page, "Accept invitation");
  await page.getByText(/Matching project found/).waitFor();
  assert(joined);
  await page
    .getByRole("heading", { name: "Join Kitchen Studio", exact: true })
    .waitFor();
}
