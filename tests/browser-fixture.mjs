import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
export async function browserFixture(name, run) {
  const assets = new Map(
    ["/shed.svg", "/geist.woff2", "/geist-mono.woff2"].map((url) => [
      url,
      readFileSync("dist" + url),
    ]),
  );
  const content = execFileSync(
    "bun",
    ["build", "tests/" + name + ".jsx", "--target=browser", "--minify"],
    { encoding: "utf8", maxBuffer: 14000000 },
  );
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  const server = createServer((req, res) => {
    if (assets.has(req.url)) {
      res.setHeader(
        "Content-Type",
        req.url.endsWith(".svg") ? "image/svg+xml" : "font/woff2",
      );
      res.end(assets.get(req.url));
      return;
    }
    res.setHeader("Content-Type", "text/html");
    res.end("<!doctype html><body><div id=root></div></body>");
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    const errors = [];
    async function open(init, context) {
      const profile =
        context ||
        (await browser.newContext({
          viewport: { width: 1440, height: 940 },
        }));
      const page = await profile.newPage();

      page.on("pageerror", (error) => {
        console.error(error);
        errors.push(error);
      });
      page.setDefaultTimeout(10000);
      if (init) await page.addInitScript(init);
      await page.goto(origin);
      await page.addStyleTag({ path: "dist/style.css" });
      await page.addScriptTag({ content });
      return page;
    }
    await run(await open(), open, origin);
    if (errors.length) throw errors[0];
  } finally {
    server.close();
    await browser.close();
  }
}
