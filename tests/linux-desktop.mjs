import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import {
  gitFor,
  desktop,
  linuxTest,
  wait,
  hostProject,
  stopHost,
  connectPeer,
  connected,
} from "./linux-harness.mjs";

await linuxTest(async (home) => {
  const repo = join(home, "Dinner service");

  mkdirSync(repo);
  const git = gitFor(home, repo);
  git("init", "-b", "main");
  writeFileSync(join(repo, "readme.txt"), "Test kitchen");
  git("add", ".");
  git(
    "-c",
    "user.name=Kitchen",
    "-c",
    "user.email=kitchen@example.test",
    "commit",
    "-m",
    "Set up dinner",
  );
  git("remote", "add", "origin", "https://example.invalid/studio/kitchen.git");
  const owner = await desktop(home, repo);
  const { button, visible, execute, snap, fill } = owner;
  await snap("workspace");
  const key = await hostProject(owner, home);
  await snap("connected");
  await button("Tasks");
  await button("New task");
  await fill("Title", "Check the dinner timer");
  await button("Save");
  await visible('.boardItem[aria-label="Check the dinner timer"]');
  await snap("task");
  const second = join(home, "peer");
  mkdirSync(second);
  const copy = join(second, "Kitchen checkout");
  git("clone", "--quiet", repo, copy);
  git(
    "-C",
    copy,
    "remote",
    "set-url",
    "origin",
    "git@example.invalid:studio/kitchen.git",
  );
  const peerGit = gitFor(second, copy);
  const readme = join(copy, "readme.txt");
  writeFileSync(readme, "Local menu");
  peerGit("add", "readme.txt");
  peerGit(
    "-c",
    "user.name=Robin",
    "-c",
    "user.email=robin@example.test",
    "commit",
    "-m",
    "Adjust menu",
  );
  const head = peerGit("rev-parse", "HEAD");
  writeFileSync(readme, "Unpublished edit");
  peerGit("add", "readme.txt");
  writeFileSync(readme, "Still editing");
  writeFileSync(join(copy, "notes.txt"), "Personal notes");
  const before = peerGit("status", "--porcelain");
  assert.match(before, /MM readme/);
  const peer = await desktop(second, copy);
  await connectPeer(peer, key, "Share");
  await wait("matching folder", () =>
    peer.execute(
      (path) =>
        document.querySelector('output[aria-label="Local checkout"]')?.value ===
        path,
      copy,
    ),
  );
  await peer.snap("link");
  await peer.button("Link and open");
  await connected(peer);
  await peer.button("Tasks");
  await peer.visible('.boardItem[aria-label="Check the dinner timer"]');
  await peer.button("New task");
  await peer.fill("Title", "Check the tutorial");
  await peer.button("Save");
  await visible('.boardItem[aria-label="Check the tutorial"]');
  await peer.snap("teammate");
  await snap("received");
  await button("Invite to server");
  await fill("Member label", "Level designer");
  await button("Test on this computer");
  await button("Create test invitation");
  await visible(".inviteMember details summary");
  await execute(() =>
    document.querySelector(".inviteMember details summary").click(),
  );
  await visible(".inviteMember .grantReceipt code");
  const invitation = await execute(() => {
    const [url, code] = document.querySelectorAll(
      ".inviteMember .grantReceipt code",
    );
    return url.innerText + "#invite=" + code.innerText;
  });
  assert(
    invitation.startsWith("http://127.0.0.1:4320/p/") &&
      invitation.includes("#invite="),
  );
  await button("Done");
  await wait("invitation released", () =>
    execute(() => {
      const close = document.querySelector(
        'dialog[open] button[title="Close"]',
      );
      if (!close || close.disabled) return false;
      close.click();
      return true;
    }),
  );
  const third = join(home, "designer");
  mkdirSync(third);
  git(
    "config",
    "--file",
    join(third, ".gitconfig"),
    "url." + repo + ".insteadOf",
    "https://example.invalid/studio/kitchen.git",
  );
  const guest = await desktop(third);
  await guest.fill("Team invitation link", invitation);
  await guest.button("Join team");
  await guest.fill("Nickname", "Alex");
  await guest.button("Accept invitation");
  const expected = join(third, "kitchen");
  await wait("suggested download location", () =>
    guest.execute(
      (path) =>
        document.querySelector('input[aria-label="Local checkout"]')?.value ===
        path,
      expected,
    ),
  );
  await guest.snap("suggestion");
  await guest.button("Download and open");
  await guest.visible(".connectedProject");
  await guest.button("Tasks");
  await guest.visible('.boardItem[aria-label="Check the tutorial"]');
  await guest.visible('.boardItem[aria-label="Check the dinner timer"]');
  await guest.snap("downloaded");
  assert.equal(
    git("-C", expected, "rev-parse", "HEAD"),
    git("rev-parse", "HEAD"),
  );
  assert.equal(git("-C", expected, "status", "--porcelain"), "");
  assert.equal(
    readFileSync(join(expected, "readme.txt"), "utf8"),
    "Test kitchen",
  );
  assert.equal(peerGit("status", "--porcelain"), before);
  assert.equal(peerGit("rev-parse", "HEAD"), head);
  assert.equal(peerGit("show", ":readme.txt"), "Unpublished edit");
  assert.equal(readFileSync(readme, "utf8"), "Still editing");
  assert.equal(readFileSync(join(copy, "notes.txt"), "utf8"), "Personal notes");

  await stopHost(owner);
  assert.equal(git("status", "--porcelain"), "");
  console.log(
    "Managed server, shared project, existing checkout, invitation, download, tasks and stop passed",
  );
});
