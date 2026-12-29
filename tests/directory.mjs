import { desktop } from "./harness.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "directory-")),
  key = randomUUID();
const server = spawn(resolve("out/shed-sync.exe"), [], {
  cwd: dir,
  windowsHide: true,
  env: { ...process.env, SHED_OWNER_KEY: key, SHED_DATA: dir, SHED_PORT: "0" },
});
try {
  const [message] = await once(server.stdout, "data");
  const url = message.toString().trim().split(" at ")[1];
  const member = await fetch(new URL("v1/keys", url), {
    method: "POST",
    headers: { authorization: "Bearer " + key },
    body: JSON.stringify({ label: "Contributor" }),
  }).then((r) => r.json());
  assert.ok(member.key);
  let code;
  for (const author of ["Ali", "Bo"]) {
    await desktop(
      "directory-" + author,
      async ({ p, label, title, btn, git, tmp, snap, repo, restart }) => {
        const first = author === "Ali";
        git(
          "remote",
          "add",
          "origin",
          first
            ? "https://user@example.org/studio/kitchen.git"
            : "ssh://git@example.org/studio/kitchen.git",
        );
        if (first)
          git("worktree", "add", "-b", "dining-room", join(tmp, "branch"));
        if (first) {
          await p.locator("aside").getByText("Tasks").first().click();
          await btn("New task");
          await label("Title").fill("Offline idea");
          await btn("Save");
          await btn("New task");
          await label("Title").fill("Try a new camera angle");
          await btn("Save");
          await btn("Project docs");
          await btn("New doc");
          await label("Title").fill("Kitchen lighting");
          await label("Description").fill(
            "Keep the counter bright during service.",
          );
          await p
            .locator("dialog input[type=file]")
            .first()
            .setInputFiles({
              name: "lighting.txt",
              mimeType: "text/plain",
              buffer: Buffer.from("Table lights stay warm."),
            });
          await btn("Save");
        }
        await title("Server projects");
        if (first) await snap("connect-server");
        await label("Server address").fill(url);
        await btn("API key");
        await label("API key").fill(first ? key : member.key);
        await label("Nickname").fill(author);
        await btn("Connect server");
        if (first) {
          await snap("directory-first-share");
          await btn("Share with server");
          await p
            .getByText("https://example.org/studio/kitchen.git", {
              exact: true,
            })
            .waitFor();
          await p.getByLabel(/Review local tasks/).check();
          await btn("Share project");
          await label("Copy Offline idea").waitFor();
          assert.equal(
            await p.locator(".localCopies input:checked").count(),
            0,
          );
          await label("Copy Offline idea").check();
          await p.locator(".copyItem summary").click();
          await snap("copy-local-work");
          await btn("Copy to team");
          await p.locator("dialog[open]").waitFor({ state: "hidden" });
          await title("Server projects");
          await p
            .locator(".serverProject")
            .filter({ hasText: "Linked" })
            .waitFor();
          await snap("server-directory");
          await btn("Invite a teammate");
          await label("Member label").fill("Chris");
          await btn("Create invitation");
          await p
            .getByRole("button", { name: "Copy invitation link" })
            .waitFor();
          code = await p.locator(".inviteMember code").textContent();
          await p.keyboard.press("Escape");
          await p.locator("aside").getByText("Tasks").first().click();
          await btn("New task");
          await label("Title").fill("Test the counter");
          await btn("Save");
          await p
            .locator("aside .branchrow")
            .filter({ hasText: "dining-room" })
            .click();
          await p.locator(".top[aria-label$=dining-room]").waitFor();
          await label("Message").fill("Look at the restaurant");
          const upload = (match) =>
            p.waitForResponse(
              (response) =>
                response.ok() &&
                response.url().endsWith("/events") &&
                response.request().method() === "POST" &&
                response.request().postData()?.includes(match),
            );
          const sent = upload("Kitchen geometry inspected.");
          await title("Send");
          await p
            .getByText("Kitchen geometry inspected.", { exact: false })
            .first()
            .waitFor();
          await p.getByTitle("Send", { exact: true }).waitFor();
          await sent;
          await title("Switch project");
          const menu = p.locator(".projectMenu");
          await snap("team-and-local");
          await menu
            .locator("button")
            .filter({ hasText: "This computer" })
            .first()
            .click();
          await p
            .locator(".currentProject small")
            .filter({ hasText: "This computer" })
            .waitFor();
          await p.locator("aside").getByText("Tasks").first().click();
          await p
            .locator(".taskCard")
            .filter({ hasText: "Offline idea" })
            .waitFor();
          assert.equal(await p.locator(".taskCard").count(), 2);
          await btn("Project docs");
          await p.getByText("lighting.txt", { exact: true }).waitFor();
          await title("Switch project");
          await menu
            .locator("button")
            .filter({ hasText: new URL(url).host })
            .first()
            .click();
          await p
            .locator(".currentProject small")
            .filter({ hasText: new URL(url).host })
            .waitFor();
          await p.locator("aside").getByText("Tasks").first().click();
          await p
            .locator(".taskCard")
            .filter({ hasText: "Test the counter" })
            .waitFor();
          assert.equal(await p.locator(".taskCard").count(), 2);
          assert.equal(await p.getByText("Try a new camera angle").count(), 0);
          await p.locator("aside").getByText("Team work").first().click();
          await btn("Copy local work");
          await p.getByText("Already copied").first().waitFor();
          await btn("Cancel");
          p = await restart();
          await p.locator("aside").getByText("Team work").first().click();
          await btn("Copy local work");
          await label("Copy Offline idea").waitFor();
          assert(await label("Copy Offline idea").isDisabled());
          await label("Copy Kitchen lighting").check();
          await title("Preview lighting.txt");
          await p
            .locator(".mediaDialog")
            .getByText(/Table lights stay warm/)
            .waitFor();
          await p.keyboard.press("Escape");
          const saveDoc = upload("Kitchen lighting");
          await btn("Copy to team");
          await p.locator("dialog[open]").waitFor({ state: "hidden" });
          await saveDoc;
        } else {
          await p
            .locator(".serverProject")
            .filter({ hasText: "Link project" })
            .click();
          assert.equal(
            await label("Local checkout").inputValue(),
            repo.replaceAll("\\", "/"),
          );
          await btn("Link and open");
          await p.locator("dialog[open]").waitFor({ state: "hidden" });
          await p.locator("aside").getByText("dining-room").waitFor();
          await p.locator("aside").getByText("Team work").first().click();
          await p
            .locator(".sharedSpace")
            .filter({ hasText: "dining-room" })
            .filter({ hasText: "Ali" })
            .waitFor();
          await p
            .locator(".sharedSpace")
            .filter({ hasText: "dining-room" })
            .locator("summary")
            .first()
            .click();
          await p
            .locator(".teamPreview")
            .getByText(/Kitchen geometry/)
            .first()
            .waitFor();
          await p
            .locator(".teamPreview")
            .getByText("done", { exact: true })
            .first()
            .waitFor();
          await snap("shared-workspaces");
          await p.keyboard.press("Escape");
          await p.locator("aside").getByText("Tasks").first().click();
          await p
            .locator(".taskCard")
            .filter({ hasText: "Test the counter" })
            .filter({ hasText: "Ali" })
            .waitFor();
          await p
            .locator(".taskCard")
            .filter({ hasText: "Offline idea" })
            .filter({ hasText: "Ali" })
            .waitFor();
          assert.equal(await p.getByText("Try a new camera angle").count(), 0);
          await btn("Project docs");
          await p.getByText("lighting.txt", { exact: true }).click();
          await p
            .locator(".mediaDialog")
            .getByText(/Table lights stay warm/)
            .waitFor();
        }
      },
    );
  }
  const headers = { authorization: "Bearer " + key };
  const projects = await fetch(new URL("v1/projects", url), { headers }).then(
    (r) => r.json(),
  );
  const shared = projects.find((row) => row.repo.includes("example.org"));
  assert.ok(code);
  await desktop(
    "invite-welcome",
    async ({ p, btn, label, git, repo, restart, snap }) => {
      git("remote", "add", "origin", shared.repo);
      await btn("Server projects");
      await label("Server address").fill(
        new URL(shared.path, url).href + "#invite=" + code,
      );
      await label("Nickname").fill("Chris");
      await p.getByText(/Invitation recognized/).waitFor();
      await btn("Accept invitation");
      await btn("I have the folder");
      await label("Local checkout").fill(repo);
      await btn("Link and open");
      await p
        .locator(".currentProject small")
        .filter({ hasText: new URL(url).host })
        .waitFor();
      const again = await restart();
      await again
        .locator(".currentProject small")
        .filter({ hasText: new URL(url).host })
        .waitFor();
      await again.locator("aside").getByText("Tasks").first().click();
      await again
        .locator(".taskCard")
        .filter({ hasText: "Test the counter" })
        .waitFor();
      await snap("invited-board");
    },
    false,
    null,
  );
  console.log(
    "Server directory, repository detection, task attribution and offline workspace discovery passed",
  );
} finally {
  if (server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
}
