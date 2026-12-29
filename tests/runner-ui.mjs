import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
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
  await p.route("**/v1/version", (r) =>
    r.fulfill({ headers, json: { protocol: 1, minimum: 1, release: "0.2.0" } }),
  );
  const phrase = "pair_" + "z".repeat(43);
  await p.route("**/v1/runners/pair", (r) =>
    r.fulfill({
      headers,
      json: { code: phrase, expires: Date.now() - 600000, ttlMs: 600000 },
    }),
  );
  await p.route("**/v1/runners/cancel-pair", (r) =>
    r.fulfill({ headers, json: { removed: true } }),
  );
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
  const zip = Buffer.from(
    zipSync(
      {
        "Kitchen.exe": new Uint8Array(1024),
        "Kitchen.pck": new Uint8Array(1024 * 1024),
      },
      { level: 0 },
    ),
  );
  const manifest = {
    bytes: zip.length,
    name: "Kitchen-Windows.zip",
    parts: [createHash("sha256").update(zip).digest("hex")],
  };
  await p.route("**/v1/runners/manifest", (r) =>
    r.fulfill({ headers, json: manifest }),
  );
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  let damaged = true;
  await p.route("**/v1/runners/download", async (r) => {
    await hold;
    const body = Buffer.from(zip);
    if (damaged) body[5] ^= 1;
    await r.fulfill({ headers, body });
  });
  await p.route("**/v1/runners/builds", (r) =>
    r.fulfill({
      headers,
      json: [
        {
          id: "1",
          name: "Kitchen-Windows.zip",
          revision: "Kitchen PC / Windows / a92b406e",
          bytes: zip.length,
          expires: Date.now() + 86000000,
        },
        {
          id: "2",
          name: "Kitchen-macOS.zip",
          revision: "Packaging laptop / macOS / 1ff8a354",
          bytes: zip.length,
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
          scope: "actions",
          limit: "actions",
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
        {
          id: "portable",
          name: "Packaging laptop",
          platform: "darwin / arm64",
          approved: true,
          online: true,
          scope: "actions",
          actions: ["Check the project"],
          builds: [],
        },
        {
          id: "old",
          name: "Backup PC",
          platform: "win32 / x64",
          scope: "actions",
          approved: true,
          online: false,
          seen: Date.now() - 40000,
          actions: ["Package demo"],
        },
        {
          id: "paused",
          name: "Empty PC",
          platform: "linux / x64",
          scope: "actions",
          approved: true,
          online: true,
          actions: [],
        },
        {
          id: "agents",
          name: "Writing PC",
          platform: "darwin / arm64",
          scope: "agents",
          approved: true,
          online: true,
          actions: ["Hidden action"],
        },
        {
          id: "pending",
          name: "Guest PC",
          platform: "win32 / x64",
          approved: false,
          limit: "both",
          online: false,
          seen: Date.now() - 60000,
          actions: [],
        },
      ],
    }),
  );
  await p.goto("http://127.0.0.1/");
  await p.evaluate(() => {
    window.showSaveFilePicker = async ({ suggestedName }) => ({
      name: suggestedName,
      async createWritable() {
        return {
          async write(data) {
            document.body.dataset.bytes = String(data.length);
          },
          async abort() {
            document.body.dataset.cancel = "1";
          },
          async close() {
            document.body.dataset.saved = suggestedName;
          },
        };
      },
    });
  });
  await p.addStyleTag({ path: "dist/style.css" });
  await p.addScriptTag({
    content: execFileSync(
      "bun",
      ["build", "tests/runner-ui.tsx", "--target=browser", "--minify"],
      { maxBuffer: 8000000, encoding: "utf8" },
    ),
  });
  await p.getByText("Profile", { exact: true }).waitFor();
  assert.equal(
    await p
      .locator(".runnerCard")
      .filter({ hasText: "Kitchen PC" })
      .getByRole("button", { name: "Use runner" })
      .count(),
    0,
  );
  await shot("devices");
  await p.getByText("Builds and tests only / 2 commands / 1 ZIP").waitFor();
  await p.getByText("Agent work only").waitFor();
  await p.getByText("Requests agents, builds and tests").waitFor();
  await p.getByText("Offline / Needs approval").waitFor();
  await p.getByText("No commands", { exact: true }).waitFor();
  assert.equal(await p.getByText("Hidden action").count(), 0);
  const reason = async (button) =>
    button.evaluate(
      (el) =>
        document.getElementById(el.getAttribute("aria-describedby"))
          ?.textContent,
    );
  const testCommand = p.getByRole("button", { name: /Run tests/ });
  assert.match(await reason(testCommand), /Wait for the current job/);
  assert.match(
    await reason(p.getByRole("button", { name: /Package demo/ })),
    /Restart the runner/,
  );
  const capabilities = p.getByLabel("Runner capability");
  await capabilities.selectOption("zip");
  assert.equal(
    await p.locator(".runnerActions").getByText("Check the project").count(),
    0,
  );
  await p.getByText("Builds and tests only / 2 commands / 1 ZIP").waitFor();
  await p.getByText("Build Windows", { exact: true }).waitFor();
  await capabilities.selectOption("check");
  assert.equal(
    await p.locator(".runnerActions").getByText("Build Windows").count(),
    0,
  );
  await p
    .locator(".runnerActions")
    .getByText("Check the project")
    .first()
    .waitFor();
  await capabilities.selectOption("agent");
  assert.equal(await p.getByText("Kitchen PC").count(), 0);
  await capabilities.selectOption("all");
  assert(await p.getByRole("button", { name: /Run tests/ }).isDisabled());
  for (const [mode, expected] of [
    ["private", /Private chats stay/],
    ["research", /Investigations are read-only/],
  ]) {
    await p.evaluate((value) => window.changeChat(value), mode);
    await p.getByText(expected).waitFor();
    const agentButton = p
      .locator(".runnerCard")
      .filter({ hasText: "Writing PC" })
      .getByRole("button", { name: "Use runner" });
    if (mode === "private") {
      assert(await agentButton.isDisabled());
      assert.match(await agentButton.getAttribute("title"), expected);
    } else {
      assert(await agentButton.isEnabled());
      assert.equal(await agentButton.getAttribute("aria-describedby"), null);
    }
    assert.match(
      await reason(p.getByRole("button", { name: /Build Windows/ })),
      expected,
    );
    assert(await p.getByRole("button", { name: /Build Windows/ }).isDisabled());
    assert.equal(await p.locator("body").getAttribute("data-sent"), null);
  }
  await p.evaluate(() => window.changeChat("team"));
  await p.getByText(/Choose where your agent works/).waitFor();
  await p.setViewportSize({ width: 375, height: 720 });
  await shot("narrow");
  await p.evaluate(() => window.changeChat("missing"));
  await p.getByText(/No approved device offers/).waitFor();
  await p.getByRole("button", { name: "Show all" }).click();
  const command = p.getByLabel("Runner command");
  await command.selectOption("Check the project");
  await p.getByText("Packaging laptop").waitFor();
  await p.getByText("Kitchen PC").waitFor();
  await shot("targets-narrow");
  await p.setViewportSize({ width: 980, height: 940 });
  await shot("targets");
  await p.setViewportSize({ width: 375, height: 720 });
  await p.getByLabel("Runner platform").selectOption("macOS / arm64");
  assert.equal(await p.getByText("Kitchen PC").count(), 0);
  assert.equal(
    await command.locator("option:checked").innerText(),
    "Check the project (1 ready)",
  );
  await p.locator(".runnerActions").getByText("Check the project").click();
  await p.getByText("3 saved changes included").waitFor();
  await p.getByText("scenes/restaurant/Kitchen.tscn").waitFor();
  const consent = p.getByRole("dialog", { name: "Review runner command" });
  const reviewShot = async (name) => {
    if (process.env.SHED_SCREENSHOTS)
      await consent.screenshot({
        path: process.env.SHED_SCREENSHOTS + "/runner-" + name + ".png",
      });
  };
  await reviewShot("sources-narrow");
  await consent.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await p.locator("body").getAttribute("data-sent"), null);
  await command.selectOption("");
  assert.equal(
    await p.getByLabel("Runner platform").inputValue(),
    "macOS / arm64",
  );
  await p.getByLabel("Runner platform").selectOption("");
  await p.setViewportSize({ width: 980, height: 940 });
  await p.getByText("Build Windows", { exact: true }).click();
  await reviewShot("sources");
  await consent.getByRole("button", { name: "Run once" }).click();
  await p.locator('body[data-sent="Build Windows"]').waitFor();
  await p.getByText("Profile", { exact: true }).click();
  await consent.getByRole("button", { name: "Run once" }).click();
  await p.locator('body[data-sent="Profile"]').waitFor();
  await p.getByText("Recent builds", { exact: true }).click();
  await p.getByLabel("Find a build").fill("missing device");
  await p.getByText(/No matching builds/).waitFor();
  await p.getByLabel("Find a build").fill("a92b406e kitchen");
  await p.getByText("Create link", { exact: true }).waitFor();
  await shot("builds");
  const save = p.getByRole("button", { name: "Save ZIP as..." });
  await save.click();
  await p.getByText("Cancel download").waitFor();
  await shot("saving");
  release();
  await p.getByText(/Build verification failed/).waitFor();
  await p.locator('body[data-cancel="1"]').waitFor();
  assert.equal(await p.locator("body").getAttribute("data-saved"), null);
  damaged = false;
  await save.click();
  await p.getByText(/Saved and verified/).waitFor();
  assert.equal(
    await p.locator("body").getAttribute("data-saved"),
    manifest.name,
  );
  assert.equal(
    await p.locator("body").getAttribute("data-bytes"),
    String(zip.length),
  );
  await shot("saved");
  await p.evaluate(() => {
    window.showSaveFilePicker = undefined;
  });
  const incoming = p.waitForEvent("download");
  await save.click();
  const download = await incoming;
  assert.equal(download.suggestedFilename(), manifest.name);
  assert.equal(await download.failure(), null);
  await download.delete();
  await p.getByText("Create link", { exact: true }).click();
  await p.getByText("Continue", { exact: true }).click();
  await p.getByLabel("Playtest link").waitFor();
  await p.getByText("Set up", { exact: true }).click();
  await p.getByPlaceholder("Use this computer's name").fill("My PC");
  const pair = p.getByRole("button", { name: "Pair this computer" });
  assert(await pair.isDisabled());
  assert.match(await reason(pair), /Add a build or test command/);
  await p.getByText(/No Codex or Claude/).waitFor();
  assert.equal(
    await p.getByText(/Runner accounts on this computer/).count(),
    0,
  );
  await shot("build-only");
  await p.getByText("Add Git check", { exact: true }).click();
  assert.equal(
    await p.getByLabel("Command", { exact: true }).inputValue(),
    "git status --short",
  );
  assert.equal(await p.locator("body").getAttribute("data-args"), null);
  await pair.click();
  assert.equal(await p.locator("body").getAttribute("data-args"), null);
  await p.getByText("Continue", { exact: true }).click();
  await p.locator("body[data-args]").waitFor();
  const paired = JSON.parse(await p.locator("body").getAttribute("data-args"));
  assert.equal(paired[paired.indexOf("--allow") + 1], "actions");
  assert.equal(
    paired[paired.indexOf("--action") + 1],
    "Check=git status --short",
  );
  assert(!paired.includes("--account"));
  await p.getByLabel("New device can run").selectOption("agents");
  assert(await pair.isDisabled());
  await p.getByTitle("Remove action").click();
  await p.getByText("Runner accounts on this computer").waitFor();
  assert(await pair.isEnabled());
  await p.getByRole("button", { name: "Another device" }).click();
  await p.getByLabel("New device can run").selectOption("actions");
  await p.getByRole("button", { name: "Create pairing code" }).click();
  await p.getByRole("button", { name: "Copy code" }).waitFor();
  await p
    .getByRole("button", { name: /View devices|Review pending devices/ })
    .click();
  await p.getByText("Set up", { exact: true }).click();
  await p.getByRole("button", { name: "Copy code" }).waitFor();
  assert(!(await p.locator("body").innerText()).includes(phrase));
  assert.match(
    await p.locator(".runnerGuide > code").innerText(),
    /--allow actions .*--pair-stdin/,
  );
  await shot("remote");
  await p.getByRole("button", { name: "Cancel code" }).click();
  await p.getByText("Code cancelled.").waitFor();
  await p.getByRole("button", { name: "This computer" }).click();
  assert.equal(
    await p.getByPlaceholder("Use this computer's name").inputValue(),
    "My PC",
  );
  await p.getByLabel("New device can run").selectOption("both");
  await shot("local");
  await p.getByText("Add command", { exact: true }).click();
  await p.getByTitle("Remove action").click();
  await p.getByText("Clear saved actions", { exact: true }).click();
  await p.getByText("Starting will remove saved actions.").waitFor();
  await p.getByText("Keep saved actions").click();
  await p.getByLabel("Use project action").selectOption("build");
  await p.getByText(/Each job starts in a fresh folder/).waitFor();
  await p.getByText(/No download\. Only logs/).waitFor();
  await p.getByLabel("Output folder").fill("../build");
  await p.getByText(/Use a relative build path/).waitFor();
  assert(await pair.isDisabled());
  assert(
    await p.getByText("Restart a paired runner", { exact: false }).isDisabled(),
  );
  await p.getByLabel("Output folder").fill("build/windows");
  await p.getByText(/The command must create/).waitFor();
  await p.getByText(/The command must create/).scrollIntoViewIfNeeded();
  await shot("setup");
  await p.getByText("Restart a paired runner", { exact: false }).click();
  await p.getByText("Continue", { exact: true }).click();
  const args = JSON.parse(await p.locator("body").getAttribute("data-args"));
  assert.equal(args[args.indexOf("--repo") + 1], "/main");
  assert(args.includes("Build Windows=build/windows"));
  assert(args.includes("--merge-actions"));
  await p.getByRole("button", { name: "Another device" }).click();
  await p.route("**/v1/runners/pair", (r) =>
    r.fulfill({
      headers,
      json: { code: phrase, deviceId: "delayed", ttlMs: 600000 },
    }),
  );
  await p.route("**/v1/runners/cancel-pair", (r) =>
    r.fulfill({ headers, json: { removed: false } }),
  );
  await p.getByRole("button", { name: "Create pairing code" }).click();
  await p.getByRole("button", { name: "Cancel code" }).click();
  await p.getByText("Code used or expired. Review pending devices.").waitFor();
  await p.route("**/v1/runners", (r) =>
    r.fulfill({
      headers,
      json: [
        {
          id: "delayed",
          name: "New workstation",
          platform: "linux",
          limit: "actions",
          scope: "actions",
          approved: false,
          online: true,
          actions: ["Check"],
        },
      ],
    }),
  );
  await p.getByTitle("Refresh runners").click();
  await p.getByRole("button", { name: "Review device" }).waitFor();
  await p.getByRole("button", { name: "Pair another device" }).click();
  assert.equal(
    await p.getByText("Code used or expired. Review pending devices.").count(),
    0,
  );
  await p.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw Error("Unavailable");
        },
      },
    }),
  );
  await p.getByRole("button", { name: "Copy template" }).click();
  await p
    .locator(".runnerGuide")
    .first()
    .getByText(/Clipboard unavailable/)
    .waitFor();
  console.log("New runner action, stable restart and pairing race passed");
} finally {
  await browser.close();
}
