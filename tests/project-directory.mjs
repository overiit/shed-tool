import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", async (p, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    const create = async (name, repo) => {
      const result = await fetch(new URL("v1/projects", url), {
        method: "POST",
        headers: { authorization: "Bearer " + key },
        body: JSON.stringify({ name, repo }),
      });
      assert(result.ok);
      return result.json();
    };
    await create("Kitchen", "https://example.org/studio/kitchen.git");
    const level = await create(
      "Level tools",
      "https://example.org/studio/levels.git",
    );
    await create("Cinematics", "https://example.org/studio/film.git");
    const label = (name) => p.getByLabel(name, { exact: true });
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    const available = p.locator(".availableProjects");
    const menu = () => p.keyboard.press("Control+Shift+o");
    const search = label("Find a project");
    const close = async () => {
      await p.keyboard.press("Escape");
      await p.locator("dialog[open]").waitFor({ state: "hidden" });
    };
    const snap = (name) =>
      p.screenshot({ path: ".context/screens/" + name + ".png" });
    const traffic = [];
    p.on("request", (r) => {
      if (r.url().includes("/v1/projects?view=directory"))
        traffic.push(r.url());
    });
    await p.evaluate(() => {
      window.reads = 0;
      window.queryRemote = () => {
        window.reads++;
        return new Promise((resolve) => {
          window.finishScan = () => {
            delete window.queryRemote;
            resolve({
              choices: [
                "https://example.org/studio/fork.git",
                "https://example.org/studio/kitchen.git",
              ],
            });
          };
        });
      };
    });
    await p.getByTitle("Server projects", { exact: true }).click();
    await label("Server address").fill(url);
    await click("API key");
    await label("API key").fill(key);
    await label("Nickname").fill("Robin");
    await click("Connect server");
    await click("Name this server");
    await label("Name on this device").fill("Playtest team");
    await click("Save name");
    await close();
    const baseline = traffic.length;
    await p.waitForTimeout(300);
    assert.equal(traffic.length, baseline);
    await menu();
    await available.getByText("Checking folders...").first().waitFor();
    assert(await available.locator("button").first().isDisabled());
    assert.equal(await available.getByText("Download").count(), 0);
    await search.fill("film");
    await search.press("Enter");
    assert(await search.isVisible());
    await search.fill("");
    assert.equal(await p.evaluate(() => window.reads), 1);
    await p.evaluate(() => window.finishScan());
    await available.getByText("Link folder").waitFor();
    assert.equal(await available.locator("button").count(), 3);
    await snap("project-directory");
    await search.fill("film");
    await search.press("Enter");
    await p.getByText("Download a copy", { exact: true }).waitFor();
    await p.getByText(/Shed will create this folder/).waitFor();
    assert.equal(
      await label("Local checkout").inputValue(),
      "/home/robin/Projects/film",
    );
    await p.getByText("16 GiB free").waitFor();
    await snap("download-folder");
    await p.evaluate(() => {
      window.download = (path) => {
        window.savedPath = path;
        throw Error("Choose a new folder name. Existing folder.");
      };
      window.suggest = (name) => "/home/robin/Projects/" + name + "-2";
    });
    await click("Download and open");
    await p.waitForFunction(() =>
      document
        .querySelector('input[aria-label="Local checkout"]')
        ?.value.endsWith("/film-2"),
    );
    assert.equal(
      await p.evaluate(() => window.savedPath),
      "/home/robin/Projects/film",
    );
    await p.evaluate(() => {
      window.download = () => {
        throw Error("Access denied by Git");
      };
      window.suggest = () => "/unwanted";
    });
    await click("Download and open");
    await p.getByText(/Access denied by Git/).waitFor();
    assert.equal(
      await label("Local checkout").inputValue(),
      "/home/robin/Projects/film-2",
    );
    await click("I have the folder");
    await p.evaluate(() => {
      window.suggest = (name) =>
        new Promise((resolve) => {
          window.finishLocation = () => resolve("/late/" + name);
        });
    });
    await click("Download a copy");
    await p.waitForFunction(() => window.finishLocation !== undefined);
    await label("Local checkout").fill("/games/movie");
    await p.evaluate(() => window.finishLocation());
    await p.waitForTimeout(100);
    assert.equal(await label("Local checkout").inputValue(), "/games/movie");
    await p.evaluate(() => {
      delete window.suggest;
      delete window.download;
    });
    await close();
    await p.setViewportSize({ width: 490, height: 680 });
    await p.locator("button.compactProject").waitFor();
    await menu();
    await available.getByText("Link folder").waitFor();
    await snap("project-directory-small");
    const hidden = await fetch(
      new URL("v1/projects/" + level.id + "/settings", url),
      {
        method: "POST",
        headers: { authorization: "Bearer " + key },
        body: JSON.stringify({
          archived: true,
          previousName: level.name,
          previousArchived: false,
        }),
      },
    );
    assert(hidden.ok);
    await available.getByText("Level tools").click();
    await p.getByText(/shared project changed/i).waitFor();
    assert.equal(await label("Local checkout").count(), 0);
    await close();
    await menu();
    await available.getByText("Link folder").click();
    await p.getByText(/Matching project found/).waitFor();
    assert.equal(
      await label("Local checkout").textContent(),
      "/studio/kitchen",
    );
    assert.equal(await p.locator(".projectLocations").count(), 0);
    await p.locator(".joinActions button.primary").waitFor();
    assert(
      await p.locator(".joinActions").evaluate((e) => {
        const rect = e.getBoundingClientRect();
        return (
          rect.bottom <= innerHeight &&
          e.contains(document.elementFromPoint(rect.x + 15, rect.y + 22))
        );
      }),
    );
    await snap("join-project-narrow");
    await click("Download a copy");
    await p.getByText(/Shed will create this folder/).waitFor();
    const focusCheck = () =>
      p.waitForFunction(
        () =>
          document.activeElement?.getAttribute("aria-label") ===
          "Local checkout",
      );
    await focusCheck();
    const pick = () => p.getByTitle("Choose local folder").click();
    await p.evaluate(() => {
      window.picker = () => {
        throw Error("picker failure");
      };
    });
    await pick();
    await p.getByText(/Could not open the folder picker/).waitFor();
    await p.evaluate(() => {
      window.picker = () =>
        new Promise((resolve) => (window.finishPick = resolve));
    });
    await pick();
    await p.waitForFunction(() => !!window.finishPick);
    await click("I have the folder");
    await focusCheck();
    await p.evaluate(() => window.finishPick("/late"));
    assert.equal(
      await label("Local checkout").textContent(),
      "/studio/kitchen",
    );
    await click("Change folder");
    assert(await label("Local checkout").isEditable());
    await p.waitForFunction(
      () =>
        document.activeElement?.getAttribute("aria-label") === "Local checkout",
    );
    await label("Local checkout").pressSequentially("/studio/kitchen-2");
    assert.equal(
      await label("Local checkout").inputValue(),
      "/studio/kitchen-2",
    );
    await label("Local checkout").fill("/studio/kitchen");
    await click("Link and open");
    await p.locator("dialog[open]").waitFor({ state: "hidden" });
    await p
      .locator(".currentProject small")
      .filter({ hasText: "Playtest team" })
      .waitFor();
    assert(
      await p
        .locator(".currentProject strong")
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize) >= 11),
    );
    await snap("project-compact");
    await menu();
    await available.getByText("Cinematics").waitFor();
    assert.equal(await available.locator("button").count(), 1);
    assert.equal(
      await p
        .locator(".projectMenu")
        .evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    );
    assert(!(await p.locator(".projectMenu").innerText()).includes(key));
    const spaces = p.locator(".checkoutSpaces");
    assert.equal(await spaces.count(), 1);
    assert.equal(await spaces.locator("button").count(), 2);
    assert.equal(
      await spaces.locator('button[aria-current="true"] strong').innerText(),
      "Team",
    );
    await spaces.getByText("Only me").waitFor();
    await p
      .locator(".chatVisibility strong")
      .getByText("Visible to team")
      .waitFor();
    await snap("project-spaces");
    await p.keyboard.press("Escape");
    await search.waitFor({ state: "hidden" });
    const route = /\/v1\/projects\?view=directory$/;
    await p.route(route, (req) => req.abort());
    await menu();
    await p.getByText(/Playtest team unavailable/).waitFor();
    await p.unroute(route);
    await click("Retry servers");
    await available.getByText("Cinematics").waitFor();
    await p.evaluate(() => {
      window.download = () => {
        window.failOpen = true;
      };
    });
    await available.getByText("Cinematics").click();
    await p.getByText(/Shed will create this folder/).waitFor();
    await click("Download and open");
    await p.getByText(/Folder unavailable/).waitFor();
    await p
      .getByRole("button", { name: "Link and open", exact: true })
      .waitFor();
    assert.equal(
      await label("Local checkout").inputValue(),
      "/home/robin/Projects/film",
    );
    console.log(
      "Discover, filter, download preview, archive race, link, narrow layout and no duplicate passed",
    );
  }),
);
