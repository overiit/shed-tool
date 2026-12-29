import { desktop } from "./harness.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";

await desktop("compatibility", async ({ p, title, label, btn }) => {
  const requests = [];
  let status = 302;
  const server = createServer((req, res) => {
    requests.push({
      path: req.url,
      key: req.headers.authorization,
      cookie: req.headers.cookie,
    });
    if (status === 302) res.setHeader("Location", req.url);
    if (status === 307) res.setHeader("Location", "/login");
    res.writeHead(status).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await btn("Settings");
    await btn("Team sync");
    await btn("Open Server projects");
    await label("Server address").fill(
      "http://127.0.0.1:" + server.address().port,
    );
    await btn("API key");
    await label("API key").fill("private-test-value");
    for (const [code, text] of [
      [302, "Redirect loop (HTTP 302)"],
      [307, "redirected the version check"],
      [200, "Check CORS"],
      [502, "HTTP 502"],
    ]) {
      status = code;
      await btn("Check connection");
      await p.getByText(text, { exact: false }).first().waitFor();
    }
    assert(requests.length >= 4);
    for (const r of requests)
      assert.deepEqual(r, {
        path: "/v1/version",
        key: undefined,
        cookie: undefined,
      });
    console.log(
      "Redirects, CORS and gateway diagnostics passed without sending credentials",
    );
  } finally {
    server.close();
  }
});
