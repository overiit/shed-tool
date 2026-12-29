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
      async ({ p, label, title, btn, git, tmp, snap, repo }) => {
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
          await p.getByLabel(/Include existing tasks/).check();
          await btn("Share project");
          await p.locator("dialog[open]").waitFor({ state: "hidden" });
          await title("Server projects");
          await p
            .locator(".serverProject")
            .filter({ hasText: "Linked" })
            .waitFor();
          await snap("server-directory");
          await btn("Invite a teammate");
          await label("Member label").fill("Chris");
          await p.getByText("Use an existing HTTPS address").click();
          await label("Public server address").fill("https://localhost");
          await btn("Create invitation");
          await p.getByText(/Enter the HTTPS address/).waitFor();
          await label("Public server address").fill("https://sync.example.com");
          await p
            .getByText(/Enter the HTTPS address/)
            .waitFor({ state: "hidden" });
          await snap("invitation-address");
          await p.getByText("Use an existing HTTPS address").click();
          await p.waitForFunction(
            () =>
              document.querySelector(".inviteMember input[type=url]")?.value ===
              "",
          );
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
          await title("Send");
          await p
            .getByText("Kitchen geometry inspected.", { exact: false })
            .first()
            .waitFor();
          await p.getByTitle("Send", { exact: true }).waitFor();
          await p.waitForTimeout(1500);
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
          assert.equal(await p.locator(".taskCard").count(), 1);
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
