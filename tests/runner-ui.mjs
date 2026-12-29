import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const p = await browser.newPage({ viewport: { width: 980, height: 940 } });
  p.setDefaultTimeout(5000);
  await p.route("http://127.0.0.1/", (r) =>
    r.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }),
  );
  const headers = {
    "X-Shed-Version": "0.2.0",
    "X-Shed-Protocol": "1",
    "X-Shed-Min-Protocol": "1",
  };
  const shot = async (label) => {
    await p.evaluate(() => document.fonts.ready);
    const dialog = p.locator("dialog").first();
    assert(
      await dialog
        .locator(".dialogbody")
        .evaluate((el) => el.scrollWidth === el.clientWidth),
    );
    if (process.env.SHED_SCREENSHOTS)
      await dialog.screenshot({
        path: process.env.SHED_SCREENSHOTS + "/runner-" + label + ".png",
      });
  };
  await p.route("**/*.woff2", (r) =>
    r.fulfill({
      path: "dist/" + new URL(r.request().url()).pathname.split("/").pop(),
    }),
  );
  await p.route("**/v1/runners/builds", (r) =>
    r.fulfill({
      headers,
      json: [
        {
          id: "1",
          name: "Kitchen-Windows.zip",
          revision: "Kitchen PC / Windows / a92b406e",
          bytes: 245900000,
          expires: Date.now() + 86000000,
        },
      ],
    }),
  );
  await p.route("**/v1/runners/link", (r) =>
    r.fulfill({ headers, json: { token: "a".repeat(43) } }),
  );
  await p.route("**/v1/runners", (r) =>
    r.fulfill({
      headers,
      json: [
        {
          id: "win",
          name: "Kitchen PC",
          platform: "win32 / x64",
          approved: true,
          online: true,
          actions: ["Build Windows", "Check the project"],
          builds: ["Build Windows"],
          release: "0.2.0",
        },
        {
          id: "linux",
          name: "Test machine",
          platform: "linux / x64",
          approved: true,
          online: true,
          busy: true,
          actions: ["Run tests"],
          release: "0.2.0",
        },
        {
          id: "mac",
          name: "Studio",
          platform: "darwin / arm64",
          release: "0.2.0",
          approved: true,
          online: true,
          actions: ["Profile"],
        },
      ],
    }),
  );
  await p.goto("http://127.0.0.1/");
  await p.addStyleTag({ path: "dist/style.css" });
  await p.addScriptTag({
    content: execFileSync(
      "bun",
      ["build", "tests/runner-ui.tsx", "--target=browser", "--minify"],
      { maxBuffer: 8000000, encoding: "utf8" },
    ),
  });
  await p.getByText("Profile", { exact: true }).waitFor();
  await shot("devices");
  assert(await p.getByRole("button", { name: /Run tests/ }).isDisabled());
  await p.setViewportSize({ width: 375, height: 720 });
  await shot("narrow");
  await p.setViewportSize({ width: 980, height: 940 });
  await p.getByText("Build Windows", { exact: true }).click();
  await p.getByText("Continue", { exact: true }).click();
  await p.locator('body[data-sent="Build Windows"]').waitFor();
  await p.getByText("Profile", { exact: true }).click();
  await p.getByText("Continue", { exact: true }).click();
  await p.locator('body[data-sent="Profile"]').waitFor();
  await p.getByText("Recent builds", { exact: true }).click();
  await p.getByText("Create link", { exact: true }).waitFor();
  await shot("builds");
  await p.getByText("Create link", { exact: true }).click();
  await p.getByText("Continue", { exact: true }).click();
  await p.getByLabel("Playtest link").waitFor();
  await p.getByText("Set up", { exact: true }).click();
  await p.getByText("Add command", { exact: true }).click();
  await p.getByTitle("Remove action").click();
  await p.getByText("Clear saved actions", { exact: true }).click();
  await p.getByText("Starting will remove saved actions.").waitFor();
  await p.getByText("Keep saved actions").click();
  await p.getByLabel("Use project action").selectOption("build");
  await p.getByLabel("Output folder").fill("build/windows");
  await shot("setup");
  await p.getByText("Restart a paired runner", { exact: false }).click();
  await p.getByText("Continue", { exact: true }).click();
  const args = JSON.parse(await p.locator("body").getAttribute("data-args"));
  assert.equal(args[args.indexOf("--repo") + 1], "/main");
  assert(args.includes("Build Windows=build/windows"));
  assert(args.includes("--merge-actions"));
  console.log("New runner action and stable restart path passed");
} finally {
  await browser.close();
}
