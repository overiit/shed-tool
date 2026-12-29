import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", async (p, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    const click = (name) =>
      p
        .locator(".projectBrowser")
        .getByRole("button", { name, exact: true })
        .click();
    const label = (name) => p.getByLabel(name, { exact: true });
    const project = (name) =>
      p.locator(".serverProject").filter({ hasText: name });
    const snap = (name) =>
      p.screenshot({ path: ".context/screens/" + name + ".png" });
    for (const name of ["film", "kitchen"]) {
      const row = await fetch(new URL("v1/projects", url), {
        method: "POST",
        headers: { authorization: "Bearer " + key },
        body: JSON.stringify({
          name,
          repo: "https://example.org/studio/" + name + ".git",
        }),
      });
      assert.equal(row.status, 201);
    }
    await p.evaluate(() => {
      window.queryRemote = () => ({
        choices: [
          "https://example.org/studio/fork.git",
          "git@example.org:studio/kitchen.git",
        ],
      });
    });
    await p.getByTitle("Server projects", { exact: true }).click();
    await label("Server address").fill(url);
    await click("API key");
    await label("API key").fill(key);
    await label("Nickname").fill("Ali");
    await click("Connect server");
    const address = label("Git address for teammates");
    await address.waitFor();
    assert(
      await p
        .getByRole("button", { name: "Share with server", exact: true })
        .isDisabled(),
    );
    await address.selectOption("https://example.org/studio/fork.git");
    await click("Share with server");
    await p.evaluate(() => {
      window.queryRemote = () => "https://example.org/studio/kitchen.git";
    });
    await click("Share project");
    await p.getByText(/Git address changed/).waitFor();
    await project("kitchen").getByText("Link project").click();
    await p.waitForFunction(
      () =>
        document.querySelector('output[aria-label="Local checkout"]')?.value ===
        "/studio/kitchen",
    );
    await click("Back");
    await project("film").click();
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
    await click("Back");
    await project("film").click();
    await p.getByText(/Shed will create this folder/).waitFor();
    await p.evaluate(() => {
      window.download = () => {
        window.failOpen = true;
      };
    });
    await click("Download and open");
    await p.getByText(/Folder unavailable/).waitFor();
    await p
      .getByRole("button", { name: "Link and open", exact: true })
      .waitFor();
    assert.equal(
      await label("Local checkout").inputValue(),
      "/home/robin/Projects/film",
    );
    assert.deepEqual(await p.evaluate(() => window.unknown || []), []);
    console.log(
      "Remote choices, address recheck, suggested folders and retries passed.",
    );
  }),
);
