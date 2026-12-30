import { addFromBranch, desktop, moreTools } from "./harness.mjs";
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
        await moreTools(p);
        if (first) {
          await moreTools(p);
          await p.locator(".navscroll").getByText("Tasks").first().click();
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
        if (!first) {
          const second = join(tmp, "Second kitchen").replaceAll("\\", "/");
          git("clone", "--local", repo, second);
          git(
            "-C",
            second,
            "remote",
            "set-url",
            "origin",
            "ssh://git@example.org:22/studio/kitchen.git",
          );
          await p.evaluate(
            (path) =>
              localStorage.setItem(
                "projects",
                JSON.stringify([
                  ...JSON.parse(localStorage.getItem("projects") || "[]"),
                  { path, id: path },
                ]),
              ),
            second,
          );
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
          await label("Project name").fill("Kitchen Studio");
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
          await moreTools(p);
          await p.locator(".navscroll").getByText("Tasks").first().click();
          await btn("New task");
          await label("Title").fill("Test the counter");
          await btn("Save");
          await addFromBranch(p, "dining-room");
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
          await p
            .locator(".currentProject strong")
            .getByText("Kitchen Studio")
            .waitFor();
          await p.keyboard.press("Control+Shift+o");
          const menu = p.locator(".projectMenu");
          await menu
            .getByText("Same folder", { exact: false })
            .first()
            .waitFor();
          await p.locator(".toast").waitFor({ state: "hidden" });
          await snap("team-and-local");
          const search = label("Find recent projects");
          await search.fill("local");
          assert.equal(await menu.locator(".profileRows button").count(), 1);
          await search.press("Enter");
          await p
            .locator(".currentProject small")
            .filter({ hasText: "This computer" })
            .waitFor();
          await moreTools(p);
          await p.locator(".navscroll").getByText("Tasks").first().click();
          await p
            .locator(".taskCard")
            .filter({ hasText: "Offline idea" })
            .waitFor();
          assert.equal(await p.locator(".taskCard").count(), 2);
          await btn("Project docs");
          await p.getByText("lighting.txt", { exact: true }).waitFor();
          await title("Switch project");
          await search.press("ArrowDown");
          await p.keyboard.press("ArrowDown");
          await p.keyboard.press("Enter");
          await p
            .locator(".currentProject small")
            .filter({ hasText: new URL(url).host })
            .waitFor();
          await moreTools(p);
          await p.locator(".navscroll").getByText("Tasks").first().click();
          await p
            .locator(".taskCard")
            .filter({ hasText: "Test the counter" })
            .waitFor();
          assert.equal(await p.locator(".taskCard").count(), 2);
          assert.equal(await p.getByText("Try a new camera angle").count(), 0);
          await moreTools(p);
          await p.locator("aside").getByText("Team work").first().click();
          await btn("Copy local work");
          await p.getByText("Already copied").first().waitFor();
          await btn("Cancel");
          p = await restart();
          await moreTools(p);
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
          await p.getByText(/Your local project keeps its chats/).waitFor();
          await p
            .locator(".folderMatches button")
            .filter({ hasText: "Second kitchen" })
            .click();
          assert.match(
            await label("Local checkout").inputValue(),
            /Second kitchen$/,
          );
          await p
            .locator(".folderMatches button")
            .filter({ hasText: "Open now" })
            .click();
          assert.equal(
            await label("Local checkout").inputValue(),
            repo.replaceAll("\\", "/"),
          );
          await btn("Link and open");
          await p.locator("dialog[open]").waitFor({ state: "hidden" });
          await p.locator("aside").getByText("dining-room").waitFor();
          await moreTools(p);
          await p.locator("aside").getByText("Team work").first().click();
          await p
            .locator(".sharedSpace")
            .filter({ hasText: "dining-room" })
            .filter({ hasText: "Ali" })
            .waitFor();
          await p
            .locator(".sharedSpace")
            .filter({ hasText: "dining-room" })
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
          const dining = p.locator("aside").getByText("dining-room");
          await dining.click();
          await p.locator('[data-team-branch="main"]').click();
          await p
            .locator(".teamDetail h3")
            .getByText("main")
            .or(p.locator(".teamDetail h3").filter({ hasText: /main/i }))
            .first()
            .waitFor();
          await dining.click();
          await p
            .locator(".teamDetail h3")
            .filter({ hasText: "dining-room" })
            .waitFor();
          await p
            .getByLabel("Find workspace or person")
            .fill("no matches here");
          await p.getByText("No matching workspaces").waitFor();
          await p
            .locator(".teamPreview")
            .getByText(/Kitchen geometry/)
            .first()
            .waitFor();
          await p.getByLabel("Find workspace or person").fill("");
          await snap("team-view");
          await p.getByLabel("Find workspace or person").fill("Ali");
          await p
            .locator(".sharedSpace")
            .filter({ hasText: "dining-room" })
            .waitFor();
          assert.equal(await p.locator(".chatDock").count(), 0);
          await p.keyboard.press("Escape");
          await moreTools(p);
          await p.locator(".navscroll").getByText("Tasks").first().click();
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
          const owner = { authorization: "Bearer " + key };
          const killed = await fetch(new URL("v1/keys/" + member.id, url), {
            method: "DELETE",
            headers: owner,
          });
          assert(killed.ok);
          await btn("New task");
          await label("Title").fill("Queued after key rotation");
          await btn("Save");
          await p
            .locator(".taskCard")
            .filter({ hasText: "Queued after key rotation" })
            .waitFor();
          const next = await fetch(new URL("v1/keys", url), {
            method: "POST",
            headers: owner,
            body: JSON.stringify({ label: "Bo" }),
          }).then((r) => r.json());
          assert(next.key);
          await title("Server projects");
          await title("Edit connection");
          await label("API key").fill(next.key);
          await btn("Connect server");
          await btn("Reconnect project");
          await btn("Cancel");
          await p.getByText("New sign-in available").waitFor();
          await snap("renew-project");
          await btn("Reconnect project");
          await btn("Continue");
          await p.locator("dialog[open]").waitFor({ state: "hidden" });
          await p
            .locator('button[title="Server projects"]')
            .filter({ hasText: "Connected" })
            .waitFor();
          const projects = await fetch(new URL("v1/projects", url), {
            headers: owner,
          }).then((r) => r.json());
          const shared = projects.find((row) =>
            row.repo.includes("example.org"),
          );
          const events = new URL(
            shared.path + "/v1/projects/" + shared.id + "/events",
            url,
          );
          const deadline = Date.now() + 15000;
          for (;;) {
            const res = await fetch(events, { headers: owner });
            assert.equal(res.status, 200);
            const feed = await res.json();
            const received = feed.events.filter(
              (e) => e.payload?.title === "Queued after key rotation",
            );
            if (received.length) {
              assert.equal(received.length, 1);
              break;
            }
            assert(
              Date.now() < deadline,
              "Queued task never reached the server",
            );
            await p.waitForTimeout(100);
          }
          await title("Server projects");
          await p
            .locator(".serverProject")
            .filter({ hasText: "Linked" })
            .click();
          await btn("Disconnect");
          await btn("Confirm disconnect");
          await p.keyboard.press("Escape");
          await p
            .locator(".currentProject small")
            .filter({ hasText: "Offline / " + new URL(url).host })
            .waitFor();
          await title("Switch project");
          await p.locator(".profileRows").getByText("This computer").waitFor();
          await p.locator(".toast").waitFor({ state: "hidden" });
          await snap("switch-offline");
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
    async ({ p, btn, title, label, git, repo, restart, snap }) => {
      git("remote", "add", "origin", shared.repo);
      await snap("start-project");
      const link = new URL(shared.path, url).href + "#invite=" + code;
      let joined = 0;
      p.on("request", (r) => {
        if (r.url().endsWith("/v1/join")) joined++;
      });
      const paste = async (text) =>
        label("Project folder").evaluate((el, text) => {
          const clipboardData = new DataTransfer();
          clipboardData.setData("text/plain", text);
          return el.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData,
              bubbles: true,
              cancelable: true,
            }),
          );
        }, text);
      assert.equal(await paste(link.slice(0, -code.length) + "short"), false);
      await p
        .getByRole("alert")
        .filter({ hasText: /Paste the full invitation/ })
        .waitFor();
      assert.equal(await paste(link), false);
      await p.getByText(/Invitation recognized/).waitFor();
      assert.equal(
        await p.locator(".joinTarget strong").innerText(),
        new URL(url).origin,
      );
      assert.equal(await p.locator("dialog .projectLocations").count(), 0);
      assert.equal(await label("Project folder").inputValue(), "");
      assert(
        !(await p.evaluate(
          (code) =>
            Array.from(document.querySelectorAll("input")).some((el) =>
              el.value.includes(code),
            ),
          code,
        )),
      );
      assert.equal(joined, 0);
      await snap("accept-team");
      await label("Nickname").fill("Chris");
      await p.getByText(/Invitation recognized/).waitFor();
      let release;
      const gate = new Promise((done) => {
        release = done;
      });
      await p.route(
        "**/v1/join",
        async (route) => {
          await gate;
          await route.continue();
        },
        { times: 1 },
      );
      await btn("Accept invitation");
      try {
        await p.locator('dialog button[title="Close"]:disabled').waitFor();
        await p.keyboard.press("Escape");
        assert(await p.locator("dialog[open]").isVisible());
      } finally {
        release();
      }
      await label("Download using").selectOption(
        "git@example.org:studio/kitchen.git",
      );
      await snap("download-options");
      await p.keyboard.press("Escape");
      const invitation = label("Team invitation link");
      await invitation.fill(
        new URL("/p/" + randomUUID(), url).href + "#invite=" + code,
      );
      await btn("Join team");
      await btn("Continue");
      await p.getByText(/This project is missing/).waitFor();
      await btn("Open saved server");
      await p.locator(".serverProject").first().waitFor();
      await p.keyboard.press("Escape");
      await invitation.fill(link);
      await btn("Join team");
      await p.getByText(/Already connected/).waitFor();
      await btn("Continue");
      await label("Download using").waitFor();
      assert.equal(joined, 1);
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
      await moreTools(again);
      await again.locator(".navscroll").getByText("Tasks").first().click();
      await again
        .locator(".taskCard")
        .filter({ hasText: "Test the counter" })
        .waitFor();
      const recovered = again
        .locator(".taskCard")
        .filter({ hasText: "Queued after key rotation" });
      await recovered.waitFor();
      assert.equal(await recovered.count(), 1);
      await snap("invited-board");
      await title("Collapse sidebar");
      await title("Switch project");
      await again
        .locator(".projectMenu button")
        .filter({ hasText: "Open on this computer" })
        .click();
      await again
        .locator(".currentProject small")
        .filter({ hasText: "This computer" })
        .waitFor();
    },
    false,
    null,
  );
  const records = new URL("v1/projects/" + shared.id + "/events", url);
  const changes = async () =>
    (await (await fetch(records, { headers })).json()).events;
  let liveTitle = "Kitchen";
  async function rename(previousName, name) {
    const res = await fetch(
      new URL("v1/projects/" + shared.id + "/settings", url),
      {
        method: "POST",
        headers,
        body: JSON.stringify({ name, previousName, previousArchived: false }),
      },
    );
    assert.equal(res.status, 200);
  }
  const toggle = async (archived) => {
    const response = await fetch(
      new URL("v1/projects/" + shared.id + "/settings", url),
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          previousName: liveTitle,
          previousArchived: !archived,
          archived,
        }),
      },
    );
    assert.equal(response.status, 200);
  };
  for (const owner of [true, false]) {
    const name = owner ? "Owner" : "Member";
    await desktop(
      "lifecycle-" + name,
      async ({ p, label, title, btn, git, snap, restart }) => {
        git("remote", "add", "origin", shared.repo);
        await title("Server projects");
        await label("Server address").fill(url);
        await btn("API key");
        await label("API key").fill(owner ? key : member.key);
        await label("Nickname").fill(name);
        await btn("Connect server");
        const row = p
          .locator(".serverDirectory .serverProject")
          .filter({ hasText: "Link project" });
        await row.waitFor();
        if (owner) {
          await title("Manage " + shared.name);
          await rename(shared.name, "Pantry");
          await label("Server project name").fill("Stale name");
          await btn("Save name");
          await title("Manage Pantry");
          await label("Server project name").fill("Kitchen");
          await btn("Save name");
          await title("Manage Kitchen");
          await snap("server-manage");
          const inviteResponse = await fetch(
            new URL(shared.path + "/v1/invites", url),
            {
              method: "POST",
              headers,
              body: JSON.stringify({ label: "Review" }),
            },
          );
          assert.ok(inviteResponse.ok);
          await btn("Archive project");
          await btn("Continue");
          await p
            .locator(".archivedProject")
            .filter({ hasText: "Kitchen" })
            .waitFor();
          await title("Refresh projects");
          await p.getByText(/This repository is already here/).waitFor();
          assert.equal(
            await p.getByRole("button", { name: "Share with server" }).count(),
            0,
          );
          await btn("Review links");
          await p.getByText("Invite / Review").waitFor();
          await snap("server-archived");
          await btn("Revoke");
          await btn("Continue");
          await p.getByText(/No pending invitations/).waitFor();
          await btn("Restore");
          await btn("Continue");
          await row.waitFor();
          assert.equal((await changes()).length > 0, true);
          return;
        }
        assert.equal(await p.getByTitle("Manage Kitchen").count(), 0);
        await row.click();
        await btn("Link and open");
        await p.locator("dialog[open]").waitFor({ state: "hidden" });
        await moreTools(p);
        await p.locator("aside").getByText("Tasks").first().click();
        await p
          .locator(".taskCard")
          .filter({ hasText: "Offline idea" })
          .waitFor();
        const waitArchived = async (page) => {
          await moreTools(page);
          await page.locator("aside").getByText("Team work").first().click();
          await page
            .locator(".teamConnection")
            .getByText(/Project archived/)
            .first()
            .waitFor();
          await page.keyboard.press("Escape");
        };
        await rename(liveTitle, "Orchard");
        liveTitle = "Orchard";
        const recentName = async (page) =>
          page.waitForFunction(() =>
            JSON.parse(localStorage.getItem("projects")).some(
              (ref) => ref.title === "Orchard",
            ),
          );
        await recentName(p);
        await toggle(true);
        await waitArchived(p);
        await btn("New task");
        await label("Title").fill("Resume this after restore");
        await p.locator(".editContent input[type=file]").setInputFiles({
          name: "notes.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("proof"),
        });
        await p
          .locator(".editContent")
          .getByText("notes.txt", { exact: false })
          .first()
          .waitFor();
        await btn("Save");
        await p
          .locator(".taskCard")
          .filter({ hasText: "Resume this after restore" })
          .waitFor();
        await p.waitForTimeout(1000);
        assert.equal((await fetch(records, { headers })).status, 503);
        const again = await restart();
        await waitArchived(again);
        await recentName(again);
        await toggle(false);
        for (let i = 0; i < 60; i++) {
          const matching = (await changes()).filter(
            (event) => event.payload.title === "Resume this after restore",
          );
          if (matching.length) {
            assert.equal(matching.length, 1);
            const hash = matching[0].payload.files[0]?.hash;
            assert.ok(hash);
            const response = await fetch(
              new URL("v1/projects/" + shared.id + "/files/" + hash, url),
              { headers },
            );
            assert.equal(await response.text(), "proof");
            return;
          }
          await again.waitForTimeout(250);
        }
        assert.fail("Archived task did not resume after restart");
      },
    );
  }
  console.log(
    "Server directory, project recovery, offline edits and workspace discovery passed",
  );
} finally {
  if (server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
}
