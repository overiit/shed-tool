import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
export async function browserFixture(name, run) {
  const content = execFileSync(
    "bun",
    ["build", "tests/" + name + ".jsx", "--target=browser", "--minify"],
    { encoding: "utf8", maxBuffer: 14000000 },
  );
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  const server = createServer((req, res) => {
    if (["/shed.svg", "/geist.woff2", "/geist-mono.woff2"].includes(req.url)) {
      res.setHeader(
        "Content-Type",
        req.url.endsWith(".svg") ? "image/svg+xml" : "font/woff2",
      );
      res.end(readFileSync("dist" + req.url));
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
    async function open() {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 940 },
      });

      page.on("pageerror", (error) => {
        console.error(error);
        errors.push(error);
      });
      page.setDefaultTimeout(10000);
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
