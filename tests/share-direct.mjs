import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";

mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", (p, open, origin) =>
  withServer(origin, (first) =>
    withServer(origin, async (second) => {
      const button = (name) =>
        p.getByRole("button", { name, exact: true }).click();
      const label = (name) => p.getByLabel(name, { exact: true });
      const snap = (name) =>
        p.screenshot({ path: ".context/screens/" + name + ".png" });
      const close = async () => {
        await p.keyboard.press("Escape");
        await p.locator("dialog[open]").waitFor({ state: "hidden" });
      };
      const connect = async (server) => {
        await label("Server address").fill(server.url);
        await button("API key");
        await label("API key").fill(server.key);
        await label("Nickname").fill("Alex");
        await button("Connect server");
      };
      const sent = [],
        reads = [];
      p.on("request", (r) => {
        const address = new URL(r.url());
        if (address.pathname === "/v1/projects") {
          if (r.method() === "POST") sent.push(address.host);
          if (r.method() === "GET") reads.push(address.host);
        }
      });
      const member = await fetch(new URL("v1/keys", first.url), {
        method: "POST",
        headers: { authorization: "Bearer " + first.key },
        body: JSON.stringify({ label: "Reviewer" }),
      }).then((r) => r.json());
      const reviewer = await open(() => {});
      await reviewer.setViewportSize({ width: 860, height: 680 });
      const press = (name) =>
        reviewer.getByRole("button", { name, exact: true }).click();
      await press("Share");
      await reviewer
        .getByLabel("Server address", { exact: true })
        .fill(first.url);
      await press("API key");
      await reviewer.getByLabel("API key", { exact: true }).fill(member.key);
      await reviewer.getByLabel("Nickname", { exact: true }).fill("Pat");
      await press("Connect server");
      await reviewer.getByText(/Only the server owner can share/).waitFor();
      assert.equal(await reviewer.getByLabel("Project name").count(), 0);
      await button("Share");
      await connect(first);
      await label("Project name").waitFor();
      assert.equal(await label("Project name").inputValue(), "kitchen");
      assert.equal(await p.locator(".projectLocations").count(), 0);
      await snap("share-confirm");
      await button("Cancel");
      await p
        .getByRole("button", { name: "Share with server", exact: true })
        .waitFor();
      await close();
      await button("Share");
      await label("Project name").waitFor();
      await close();
      assert.deepEqual(sent, []);
      await p.getByTitle("Server projects", { exact: true }).click();
      await button("Add server");
      await connect(second);
      await p
        .getByRole("button", { name: "Share with server", exact: true })
        .waitFor();
      await close();
      reads.length = 0;
      await button("Share");
      await p.getByText(/Where do you want to share/).waitFor();
      await snap("share-where");
      assert.deepEqual(reads, []);
      const host = new URL(first.url).host;
      const directory = new URL("/v1/projects?view=directory", first.url).href;
      await p.route(directory, (route) => route.abort());
      await p
        .locator(".projectLocations")
        .getByText(host, { exact: true })
        .click();
      await p.getByRole("button", { name: "Retry connection" }).waitFor();
      await p.unroute(directory);
      await button("Retry connection");
      await label("Project name").fill("Dinner team");
      assert(reads.length > 0 && reads.every((h) => h === host));
      assert.deepEqual(sent, []);
      await button("Share project");
      await p.locator(".connectedProject").waitFor();
      assert.deepEqual(sent, [host]);
      assert.equal(
        await p.getByText("Invite to server", { exact: true }).count(),
        1,
      );
      const other = await open(() => {
        window.ssh = true;
      });
      const click = (name) =>
        other.getByRole("button", { name, exact: true }).click();
      await click("Share");
      await other.getByLabel("Server address", { exact: true }).fill(first.url);
      await click("API key");
      await other.getByLabel("API key", { exact: true }).fill(first.key);
      await other.getByLabel("Nickname", { exact: true }).fill("Alex");
      await click("Connect server");
      await other.getByText(/Matching project found/).waitFor();
      assert.equal(
        await other.getByLabel("Local checkout").textContent(),
        "/studio/kitchen",
      );
      await click("Link and open");
      await other.locator(".connectedProject").waitFor();
      assert.equal(
        await other.locator(".currentProject strong").innerText(),
        "Dinner team",
      );
      assert.deepEqual(await p.evaluate(() => window.unknown || []), []);
      console.log(
        "Review before sharing, no writes on cancel, explicit server selection and existing project match passed",
      );
    }),
  ),
);
