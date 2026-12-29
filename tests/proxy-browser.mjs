import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", async (page, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    let mode = "loop";
    const requests = [];
    const secret = "untrusted-proxy-body";
    const proxy = createServer((req, res) => {
      requests.push({
        path: req.url,
        method: req.method,
        auth: !!req.headers.authorization,
        cookie: !!req.headers.cookie,
        referrer: !!req.headers.referer,
      });
      if (mode === "probe-failed") return res.destroy();
      if (mode === "stalled") return;
      if (mode !== "cors" && mode !== 502 && mode !== 526)
        res.setHeader("Access-Control-Allow-Origin", origin);
      if (mode === "private-redirect" || mode === "private-error") {
        if (req.method === "OPTIONS") {
          res
            .writeHead(204, {
              "Access-Control-Allow-Headers":
                "Authorization,X-Shed-Version,X-Shed-Protocol",
            })
            .end();
          return;
        }
        if (req.url !== "/v1/version") {
          if (mode === "private-redirect")
            res.writeHead(307, { Location: "/login" }).end();
          else
            res
              .writeHead(502, { "Content-Type": "application/json" })
              .end(JSON.stringify({ error: secret }));
          return;
        }
      }
      if (mode === "loop" || mode === "login") {
        res
          .writeHead(mode === "loop" ? 302 : 307, {
            Location: mode === "loop" ? req.url : "/login",
          })
          .end();
        return;
      }
      if (typeof mode === "number") {
        res
          .writeHead(mode, { "Content-Type": "application/json" })
          .end(JSON.stringify({ error: secret }));
        return;
      }
      if (mode === "html") {
        res
          .writeHead(200, { "Content-Type": "text/html" })
          .end("<html>" + secret + "</html>");
        return;
      }
      const protocol = mode === "newer" ? 2 : 1;
      const version = { release: "1.2.3", protocol, minimum: protocol };
      if (mode !== "stripped")
        res.setHeader(
          "Access-Control-Expose-Headers",
          "X-Shed-Version,X-Shed-Protocol,X-Shed-Min-Protocol",
        );
      res.writeHead(200, {
        "Content-Type": "application/json",
        "X-Shed-Version": version.release,
        "X-Shed-Protocol": protocol,
        "X-Shed-Min-Protocol": protocol,
      });
      if (mode === "cached") version.protocol = 2;
      if (mode === "truncated") {
        res.write("{");
        setTimeout(() => res.destroy(), 150);
        return;
      }
      if (mode === "pending") {
        res.write("{");
        return;
      }
      if (mode === "oversize") res.write(" ".repeat(8193));
      res.end(JSON.stringify(version));
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    try {
      const address = "http://127.0.0.1:" + proxy.address().port;
      await page.exposeFunction("diagnose", async (target) => {
        assert.equal(target, address + "/v1/version");
        const response = await fetch(target, {
          redirect: "manual",
          credentials: "omit",
        });
        const location = response.headers.get("location");
        await response.body?.cancel();
        return {
          status: response.status,
          same: !!location && new URL(location, target).href === target,
        };
      });
      await page
        .context()
        .addCookies([{ url: address, name: "fixture", value: "test" }]);
      const btn = (name) =>
        page.getByRole("button", { name, exact: true }).click();
      const field = (name) => page.getByLabel(name, { exact: true });
      const result = (text) =>
        page.locator(".versionCheck").getByText(text).waitFor();
      const snap = (name) =>
        page.screenshot({ path: ".context/screens/" + name + ".png" });
      await page.getByTitle("Server projects", { exact: true }).click();
      for (const [invalid, reason] of [
        [address + "?token=invalid", "without credentials"],
        [address + "?", "without credentials"],
        [address + "#", "without credentials"],
        [address.replace("://", "://guest:guest@"), "without credentials"],
        ["http://example.org", "requires HTTPS"],
      ]) {
        await field("Server address").fill(invalid);
        await btn("Check connection");
        await result(reason);
      }
      assert.equal(requests.length, 0);
      await field("Server address").fill(
        address + "#invite=abcdefghijklmno12345",
      );
      await btn("Check connection");
      await result("Redirect loop (HTTP 302)");
      await result("rule for this hostname only");
      await snap("server-proxy");
      await field("Nickname").fill("Alix");
      await btn("Accept invitation");
      await page
        .getByRole("alert")
        .filter({ hasText: "Redirect loop" })
        .waitFor();
      await field("Server address").fill(address + "/");
      await btn("API key");
      await field("Nickname").fill("Alix");
      await field("API key").fill("fixture-key");
      mode = 403;
      await btn("Connect server");
      await page
        .getByRole("alert")
        .filter({ hasText: "Access blocked (HTTP 403)" })
        .waitFor();
      for (const [scenario, text] of [
        ["login", "redirected the version check"],
        ["cors", "Check CORS"],
        ["probe-failed", "Cannot reach Shed sync"],
        ["truncated", "response was interrupted"],
        ["html", "Received a web page"],
        ["stripped", "Missing Shed version headers"],
        ["newer", "Update this client"],
        ["cached", "inconsistent version"],
        ["oversize", "inconsistent version"],
        [401, "Access blocked (HTTP 401)"],
        [404, "Version endpoint missing"],
        [429, "Too many checks"],
        [502, "internal port"],
        [526, "Origin TLS failed"],
        ["ok", "is compatible"],
      ]) {
        mode = scenario;
        await btn("Check connection");
        await result(text);
        assert.equal(await page.getByText(secret).count(), 0);
        assert.equal(
          await page.getByText("Access blocked (HTTP 403)").count(),
          0,
        );
      }
      await page.evaluate(() => {
        const timeout = AbortSignal.timeout.bind(AbortSignal);
        AbortSignal.timeout = (ms) => timeout(ms === 15000 ? 320 : ms);
        window.restoreTimeout = () => {
          AbortSignal.timeout = timeout;
        };
      });
      for (const [scenario, text] of [
        ["pending", "response timed out"],
        ["stalled", "check timed out"],
      ]) {
        mode = scenario;
        await btn("Check connection");
        await result(text);
      }
      await page.evaluate(() => window.restoreTimeout());
      assert(requests.length >= 15);
      for (const request of requests)
        assert.deepEqual(request, {
          method: "GET",
          path: "/v1/version",
          auth: false,
          cookie: false,
          referrer: false,
        });
      for (const [scenario, text] of [
        ["private-error", "HTTP 502 without Shed headers"],
        ["private-redirect", "Connection failed. Check proxy access"],
      ]) {
        mode = scenario;
        await btn("Connect server");
        await page.getByRole("alert").filter({ hasText: text }).waitFor();
        assert.equal(await page.getByText(secret).count(), 0);
      }
      assert.equal(requests.filter((r) => r.path.includes("/login")).length, 0);
      assert.equal(
        requests.filter(
          (r) => r.auth && r.path === "/v1/projects?view=directory",
        ).length,
        2,
      );
      mode = "pending";
      const request = page.waitForEvent(
        "requestfailed",
        (r) => r.url() === address + "/v1/version",
      );
      const response = page.waitForResponse(address + "/v1/version");
      await btn("Check connection");
      await response;
      await field("Server address").fill(url);
      await request;
      await result("Checks the server without using");
      assert.equal(await field("API key").inputValue(), "");
      await btn("Check connection");
      await result("is compatible");
      await page.setViewportSize({ width: 440, height: 800 });
      await snap("server-ready");
      await page.setViewportSize({ width: 1440, height: 940 });
      await field("API key").fill(key);
      await btn("Connect server");
      await page.getByText("Share with server", { exact: true }).waitFor();
      console.log(
        "Public connection checks, proxy failures and sign-in recovery passed",
      );
    } finally {
      proxy.close();
      proxy.closeAllConnections();
    }
  }),
);
