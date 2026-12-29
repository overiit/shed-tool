import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  linuxTest,
  connected,
  connectPeer,
  desktop,
  gitFor,
  hostProject,
  stopHost,
  wait,
} from "./linux-harness.mjs";

await linuxTest(async (home) => {
  const second = join(home, "reviewer");
  const repo = join(home, "Kitchen");
  const copy = join(second, "Kitchen copy");
  const origin = join(home, "Team kitchen.git");
  const scene = "dining room.tscn";
  const draft = "unfinished.txt";
  const light = "Light the dining room at dusk";
  const note = "Check that the lights come on before sunset.";
  const dialog = 'dialog[open][aria-label="Send to team"]';
  const git = gitFor(home, repo);
  const remote = gitFor(home, origin);
  const reviewer = gitFor(second, copy);
  const head = (run) => run("rev-parse", "HEAD").trim();

  async function revisions(client) {
    await client.button("Team work");
    await client.button("Revisions", ".teamView nav");
    await client.visible(".teamRevisions .oldRevisions");
  }

  async function shareStep(client) {
    await client.visible(".sendRevision textarea");
    assert(
      await client.execute(
        () => !document.querySelector(".sendRevision input:checked"),
      ),
    );
  }

  mkdirSync(repo);
  mkdirSync(second);
  git("init", "-b", "main");
  git("config", "user.name", "Alex");
  git("config", "user.email", "alex@example.test");
  writeFileSync(join(repo, "readme.txt"), "Service starts at dusk.\n");
  git("add", "readme.txt");
  git("commit", "-m", "Set up dinner");
  const base = head(git);
  git("clone", "--bare", "--no-local", repo, origin);
  git("clone", "--no-local", origin, copy);
  reviewer("remote", "remove", "origin");
  assert.equal(head(reviewer), base);
  assert.equal(head(remote), base);
  const owner = await desktop(home, repo);
  const key = await hostProject(owner, home, "git-host");
  const peer = await desktop(second, copy);
  await connectPeer(peer, key);
  await wait("unlinked project", () =>
    peer.execute(() => {
      const row = [...document.querySelectorAll("button.serverProject")].find(
        (el) => el.innerText.includes("Add folder") && !el.disabled,
      );
      if (!row) return false;
      row.click();
      return true;
    }),
  );
  await peer.button("I have the folder");
  await peer.fill("Local checkout", copy);
  await peer.button("Link and open");
  await peer.approve('dialog[open][aria-label="Confirm action"]', "Continue");
  await connected(peer);
  git("remote", "add", "origin", origin);
  reviewer("remote", "add", "origin", origin);
  git("fetch", "origin");
  reviewer("fetch", "origin");
  git("branch", "--set-upstream-to=origin/main");
  reviewer("branch", "--set-upstream-to=origin/main");
  await revisions(peer);
  writeFileSync(join(repo, draft), "Leave this on this machine.\n");
  git("add", draft);
  writeFileSync(join(repo, scene), "[gd_scene format=3]\n");
  const pending = git("ls-files", "--stage", "--", draft);
  assert(pending);
  await owner.button("Git quick actions");
  await owner.button("Send to team");
  await owner.visible(".sendRevision .sendList input");
  assert(
    await owner.execute((name) => {
      const rows = [
        ...document.querySelectorAll(".sendRevision .sendList label"),
      ];
      const input = rows
        .find((row) => row.querySelector("span")?.innerText.trim() === name)
        ?.querySelector("input");
      if (
        rows.length !== 2 ||
        !input ||
        rows.some((row) => row.querySelector("input:checked"))
      )
        return false;
      input.click();
      return true;
    }, scene),
  );
  await owner.fill("What changed?", light);
  await owner.snap("git-files");
  await owner.button("Review commit", dialog);
  await owner.visible(".sendRevision details summary");
  assert.equal(head(git), base);
  await owner.approve(dialog, "Commit locally");
  await owner.visible(".sendDestination");
  const saved = head(git);
  assert.notEqual(saved, base);
  assert.equal(git("log", "-1", "--format=%s").trim(), light);
  assert.equal(git("diff", "--name-only", base, saved).trim(), scene);
  assert.equal(git("ls-files", "--stage", "--", draft), pending);
  assert.equal(head(remote), base);
  await owner.button("Check Git", dialog);
  await owner.visible(".sendRevision details[open] .sendList");
  assert(
    await owner.execute(
      (path, sha, target) => {
        const files = document.querySelector(
          ".sendRevision details[open] .sendList",
        );
        const commits = document.querySelectorAll(
          ".sendRevision .sendList code",
        );
        return (
          files?.innerText.trim() === path &&
          commits.length === 1 &&
          commits[0].title === sha &&
          document.querySelector(".sendDestination div")?.innerText.trim() ===
            target
        );
      },
      scene,
      saved,
      origin,
    ),
  );
  await owner.snap("git-push");
  const confirmation = 'dialog[open][aria-label="Push to Git?"]';
  await owner.button("Push to Git", dialog);
  await owner.button("Cancel", confirmation);
  await wait("cancelled push", () =>
    owner.execute(
      (selector) => !document.querySelector(selector),
      confirmation,
    ),
  );
  await delay(350);
  assert.equal(head(remote), base);
  await owner.button("Push to Git", dialog);
  await owner.visible(confirmation);
  assert.equal(head(remote), base);
  await owner.approve(confirmation, "Push now");
  await shareStep(owner);
  assert.equal(head(remote), saved);
  assert.equal(
    remote("ls-tree", "--name-only", "HEAD").trim(),
    scene + "\nreadme.txt",
  );
  assert.equal(remote("show", "HEAD:" + scene), "[gd_scene format=3]\n");
  assert.equal(git("ls-files", "--stage", "--", draft), pending);
  const until = Date.now() + 650;
  do {
    assert.equal(
      await peer.execute(
        () => document.querySelectorAll("[data-revision]").length,
      ),
      0,
    );
    await delay(120);
  } while (Date.now() < until);
  await owner.fill("What should teammates test?", note);
  await owner.snap("git-share");
  await owner.approve(dialog, "Share revision");
  await peer.visible(".teamRevisions .handoffText");
  assert(
    await peer.execute(
      (id, body) => {
        const entries = document.querySelectorAll(
          ".teamRevisions [data-revision]",
        );
        return (
          entries.length === 1 &&
          entries[0].querySelector(".handoffText")?.innerText === body &&
          entries[0].innerText.includes(id.slice(0, 8)) &&
          entries[0].innerText.includes("Test this revision")
        );
      },
      saved,
      note,
    ),
  );
  assert.equal(head(reviewer), base);
  await wait("host identity", () =>
    peer.execute(() =>
      Array.from(document.querySelectorAll(".teamRevisions .teamMember")).some(
        (row) => row.innerText.startsWith("Server host /"),
      ),
    ),
  );
  await peer.snap("git-received");
  await peer.button("Send to team", ".teamRevisions");
  await peer.button("Check Git", dialog);
  await peer.button("Pull changes", dialog);
  const pull = 'dialog[open][aria-label="Pull changes?"]';
  await peer.visible(pull);
  assert.equal(head(reviewer), base);
  await peer.approve(pull, "Pull now");
  await shareStep(peer);
  assert.equal(head(reviewer), saved);
  assert.equal(reviewer("status", "--porcelain"), "");
  assert.equal(head(remote), saved);
  assert.equal(git("status", "--porcelain"), "A  " + draft + "\n");
  await peer.button("Close", dialog);
  await stopHost(owner);
  console.log(
    "Selected commit, push cancellation, exact push, revision sync and approved peer pull passed",
  );
});
