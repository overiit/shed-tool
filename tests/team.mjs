import { desktop } from "./harness.mjs";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, renameSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
import { setTimeout as delay } from "node:timers/promises";

const tmp = mkdtempSync(join(tmpdir(), "shed-team-")),
  origin = join(tmp, "origin.git"),
  key = randomUUID();
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("SHED_")),
);
const server = spawn(resolve("out/shed-sync.exe"), [], {
  cwd: tmp,
  windowsHide: true,
  env: { ...env, SHED_OWNER_KEY: key, SHED_PORT: "0", SHED_DATA: tmp },
});
try {
  const [line] = await once(server.stdout, "data");
  const url = line.toString().trim().split(" at ")[1];
  const connect = async ({ p, btn, label }, nickname, invite) => {
    await btn("Settings");
    await btn("Team sync");
    await label("Server address").fill(url);
    const method = invite ? "Invitation code" : "API key";
    await btn(method);
    await label(method).fill(invite || key);
    await label("Nickname").fill(nickname);
    await p.getByLabel(/I trust this server/).check();
    if (!invite) {
      await btn("Choose project");
      await label("Project name").fill("Kitchen");
      await btn("Create and connect");
    } else await btn("Connect");
    await p
      .locator("dialog")
      .getByText("Connected", { exact: true })
      .first()
      .waitFor();
  };
  execFileSync("git", ["init", "--bare", "-b", "main", origin]);
  let invitation, sha;
  await desktop("sender", async (a) => {
    const { p, git, title, btn, label } = a;
    git("remote", "add", "origin", origin);
    git("add", ".");
    git("commit", "-m", "Raise speed");
    git("push", "-u", "origin", "main");
    sha = git("rev-parse", "HEAD").trim();
    await title("Refresh");
    await label("Message").fill("Check the shared image @dish");
    await p.locator(".refMenu button").first().click();
    await title("Send");
    await p
      .locator(".answer strong")
      .getByText("Image checked.", { exact: true })
      .or(p.locator(".answer strong").filter({ hasText: "Image checked." }))
      .first()
      .waitFor();
    await btn("Add choices to chat");
    assert.match(await label("Message").inputValue(), /Brightness = 1/);
    assert(
      !(await p
        .locator(".answer")
        .innerText()
        .then((s) => s.includes("SHED_CONTROLS"))),
    );
    await btn("Assets");
    await p.getByTitle("Collapse to side panel").waitFor();
    await btn("Document license");
    await p.locator("dialog textarea[name=body]").fill("Shared license note");
    await btn("Save record");
    await title("Close assets");
    await connect(a, "Alice");
    await p.getByText("Share local changes", { exact: false }).click();
    await p.getByLabel(/dish.png \(license/).check();
    await btn("Share selected");
    await label("Member label").fill("Playtester");
    await btn("Create invitation");
    invitation = await p.locator("dialog code:visible").last().innerText();
    await p.keyboard.press("Escape");
    await p.locator("aside").getByText("Tasks").first().click();
    await btn("New task");
    await label("Title").fill("Test a shared revision");
    await btn("Save");
    await p.locator("aside").getByText("Team work").first().click();
    await p.locator(".oldRevisions > summary").click();
    await btn("Revision notes");
    await label("Handoff note").fill("Test the kitchen with two controllers.");
    await btn("Share handoff");
    await delay(1800);
  });
  await desktop("receiver", async (a) => {
    const { p, git, btn, title, snap } = a;
    git("remote", "add", "origin", origin);
    await title("Refresh");
    await connect(a, "Bob", invitation);
    await p.keyboard.press("Escape");
    await btn("Assets");
    await p.getByTitle("Collapse to side panel").waitFor();
    await p.getByText("Shared license note", { exact: true }).waitFor();
    await title("Close assets");
    await p.locator("aside").getByText("Tasks").first().click();
    await p.getByText("Test a shared revision").waitFor();
    await p.locator("aside").getByText("Team work").first().click();
    await p.locator(".oldRevisions > summary").click();
    await p
      .getByText("Test the kitchen with two controllers.", { exact: true })
      .waitFor();
    const share = p
      .locator("dialog button")
      .filter({ hasText: sha.slice(0, 8) })
      .first();
    await share.click();
    await p.getByText("Local edits or pending operation").waitFor();
    await snap("revision-local-edits");
    await btn("Cancel");
    assert(!git("branch", "--list", "main-review").trim());
    renameSync(origin, origin + ".offline");
    await p.locator(".oldRevisions > summary").click();
    await share.click();
    await p.getByText(/Cannot reach origin/).waitFor();
    await p.evaluate(() => {
      const proto = IDBObjectStore.prototype,
        put = proto.put;
      proto.put = function (value, ...args) {
        if (value?.branch === "main-review" && value.role === "assistant") {
          proto.put = put;
          throw Error("Interrupted after checkout");
        }
        return put.call(this, value, ...args);
      };
    });
    await btn("Open separate copy");
    await p.getByText(/Interrupted after checkout/).waitFor();
    await btn("Resume separate copy");
    await p.locator(".top strong").getByText("main-review").first().waitFor();
    assert.equal(git("rev-parse", "main-review").trim(), sha);
    assert(!git("branch", "--list", "main-review-2").trim());
    renameSync(origin + ".offline", origin);
    assert.match(git("diff"), /speed = 10/);
    await p
      .locator(".answer strong")
      .filter({ hasText: "Image checked." })
      .waitFor();
    await p
      .locator(".feed article img")
      .first()
      .evaluate((el) => el.decode());
    await btn("Add choices to chat");
    assert.match(await a.label("Message").inputValue(), /Brightness = 1/);
    await snap("offline-handoff");
    await btn("Project actions");
    await p.getByRole("button", { name: "More actions" }).click();
    await p.locator("dialog").getByText("Playtest").first().waitFor();
    console.log("Offline desktop handoff passed");
    await p.keyboard.press("Escape");
    const teammate = join(tmp, "teammate");
    git("clone", origin, teammate);
    const next = (scene) => {
      writeFileSync(join(teammate, "demo.tscn"), scene);
      git(
        "-C",
        teammate,
        "-c",
        "user.name=Alice",
        "-c",
        "user.email=alice@example.invalid",
        "commit",
        "-am",
        scene,
      );
      git("-C", teammate, "push", "origin", "HEAD:refs/heads/main-review");
      return git("-C", teammate, "rev-parse", "HEAD").trim();
    };
    const check = async () => {
      await p.locator("aside").getByText("Team work").first().click();
      await p
        .locator(".sharedSpace")
        .filter({ hasText: "main-review" })
        .getByRole("button", { name: "Check version" })
        .click();
      await p.locator(".revisionCompare").waitFor();
    };
    next("Move tables away from the door");
    await check();
    await p.getByText("Move tables away from the door").waitFor();
    await snap("revision-update");
    const latest = next("Add a second exit");
    await btn("Update and open");
    await p.getByText(/pushed version changed/).waitFor();
    assert.equal(git("rev-parse", "main-review").trim(), sha);
    await btn("Check again");
    await p.getByText("Add a second exit").waitFor();
    await btn("Update and open");
    await p.locator(".sharedRevision").waitFor({ state: "hidden" });
    assert.equal(git("rev-parse", "main-review").trim(), latest);
    assert.match(git("diff"), /speed = 10/);
    renameSync(origin, origin + ".offline");
    await check();
    await p.getByText(/Cannot reach origin/).waitFor();
    assert.equal(
      await p.getByRole("button", { name: "Update and open" }).count(),
      0,
    );
    await snap("revision-offline");
    const checkout = git("worktree", "list", "--porcelain")
      .split("worktree ")
      .find((v) => v.includes("branch refs/heads/main-review"))
      .split("\n")[0];
    git("-C", checkout, "commit", "--allow-empty", "-m", "New local change");
    await btn("Open workspace");
    await p.locator(".sharedRevision").waitFor({ state: "hidden" });
    console.log("Stale, refreshed, clean and offline versions passed");
  });
} finally {
  if (server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  rmSync(tmp, { recursive: true, force: true, maxRetries: 10 });
}
