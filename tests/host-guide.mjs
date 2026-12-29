import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", async (p, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    const button = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    const label = (name) => p.getByLabel(name, { exact: true });
    const snap = (name) =>
      p.screenshot({ path: ".context/screens/" + name + ".png" });
    const requests = [];
    let fail = true;
    await p.route("https://sync.example.org/**", async (route) => {
      const req = route.request();
      requests.push({
        address: req.url(),
        credential: req.headers().authorization,
        method: req.method(),
      });
      if (fail) return route.abort("failed");
      const { pathname, search } = new URL(req.url());
      const res = await route.fetch({
        url: new URL(pathname + search, url).href,
        headers: { ...req.headers(), origin },
        maxRedirects: 0,
      });
      await route.fulfill({ response: res });
    });
    await p.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.copied = text;
          },
        },
      }),
    );
    await button("Settings");
    await button("Host sync");
    await button("Team server");
    const domain = label("Server domain");
    for (const bad of [
      "http://coolify.local",
      "127.0.0.1",
      "https://user:pass@studio.example.org",
      "sync.example.org:4320",
      "sync.example.org/#invite=secret",
      "localhost",
      "x.y;whoami",
      "sync.example.org/sub",
    ]) {
      await domain.fill(bad);
      await p.getByText(/Use a domain such as/).waitFor();
      assert.equal(await p.locator(".setupSnippet").count(), 0);
    }
    await domain.fill("https://SYNC.example.org/");
    await button("Copy release tag");
    const tag = await p.evaluate(() => window.copied);
    await button("Copy build variable");
    assert.equal(
      await p.evaluate(() => window.copied),
      "SHED_VERSION=" + tag.slice(1),
    );
    await snap("host-source");
    await button("Set up domain");
    await button("Copy Coolify domain");
    assert.equal(
      await p.evaluate(() => window.copied),
      "https://sync.example.org:4320",
    );
    assert.equal(requests.length, 0);
    await snap("host-coolify");
    await button("Check server");
    const signIn = p.getByRole("button", { name: "Continue to sign-in" });
    assert.equal(await signIn.count(), 0);
    await button("Check connection");
    await p.locator(".hostGuide [data-result=issue]").waitFor();
    assert.equal(await signIn.count(), 0);
    fail = false;
    await button("Check connection");
    await p.getByText(/is compatible. Access is still unchecked/).waitFor();
    assert(
      requests.length > 0 &&
        requests.every(
          (r) =>
            !r.credential &&
            r.address === "https://sync.example.org/v1/version",
        ),
    );
    await snap("host-verify");
    await button("Docker Compose");
    await button("This computer");
    await button("Team server");
    assert.equal(await domain.inputValue(), "https://sync.example.org");
    await button("Copy setup commands");
    const text = await p.evaluate(() => window.copied);
    assert(
      text.includes("docker compose up -d --build --wait") &&
        text.includes("umask 077") &&
        !text.includes(key),
    );
    await snap("host-compose");
    await p.getByText("Resume after a build failure").click();
    await button("Copy resume commands");
    const resume = await p.evaluate(() => window.copied);
    assert(
      resume.includes(".shed-sync/docker/owner") &&
        resume.includes("Restore your original file") &&
        !resume.includes("openssl"),
    );
    await button("Set up domain");
    await button("Copy Caddy site");
    assert.equal(
      await p.evaluate(() => window.copied),
      "sync.example.org {\n    reverse_proxy 127.0.0.1:4320\n}",
    );
    await button("Check server");
    assert.equal(await signIn.count(), 0);
    await button("Check connection");
    await button("Continue to sign-in");
    await button("Back to setup");
    assert.equal(await domain.inputValue(), "https://sync.example.org");
    assert.equal(
      await p
        .getByRole("button", { name: "Docker Compose" })
        .getAttribute("aria-pressed"),
      "true",
    );
    await button("Check connection");
    await button("Continue to sign-in");
    await label("Server address").waitFor();
    assert.equal(
      await label("Server address").inputValue(),
      "https://sync.example.org",
    );
    assert.equal(await label("API key").inputValue(), "");
    await label("API key").fill(key);
    await label("Nickname").fill("Alex");
    await button("Connect server");
    await p.getByText("Share with server", { exact: true }).waitFor();
    assert(!(await p.locator("body").innerText()).includes(key));
    assert.equal(
      await p.evaluate(() => localStorage.getItem("shed.hostGuide")),
      null,
    );
    await p.keyboard.press("Escape");
    await p.setViewportSize({ width: 490, height: 680 });
    await p.getByTitle("Show sidebar").waitFor();
    await p.keyboard.press("Control+Shift+o");
    await p.locator(".projectMenu").getByText("Server projects").click();
    await button("Add server");
    await button("Set up a team server");
    await domain.fill("sync.example.org");
    await p.evaluate(
      () =>
        (navigator.clipboard.writeText = async () => {
          throw Error("denied");
        }),
    );
    await button("Set up domain");
    await button("Copy Coolify domain");
    await p.getByText(/Clipboard unavailable/).waitFor();
    assert(
      await p
        .locator(".hostGuide")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    await snap("host-narrow");
    console.log(
      "Server guides, validated hostnames, safe previews and authenticated connection passed",
    );
  }),
);
