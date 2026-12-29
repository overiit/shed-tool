import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserFixture } from "./browser-fixture.mjs";

const temp = mkdtempSync(join(tmpdir(), "shed-send-"));
const repo = join(temp, "Bistro"),
  remote = join(temp, "team.git");
const scene = "dining room.tscn",
  draft = "draft-orders.gd";
const branch = "lighting";
const run = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: join(temp, "none"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_ALLOW_PROTOCOL: "file",
      GIT_TERMINAL_PROMPT: "0",
    },
  }).replace(/[\r\n]+$/, "");
let active = repo;
const git = (...args) => run(active, ...args);
const pushed = () => run(remote, "rev-parse", "HEAD");
const head = () => git("rev-parse", "HEAD");
const scope = () => ({
  branch,
  head: head(),
  stamp: head(),
  remote: "origin",
  address: "https://example.test/bistro.git",
  link: false,
  changes: git("status", "--porcelain", "-z")
    .split("\0")
    .filter(Boolean)
    .map((s) => ({
      path: s.slice(3),
      index: s[0].trim() || ".",
      work: s[1].trim() || ".",
    })),
});
let relation = "";
let interrupt = false;
let hold = false,
  pending;
const ops = [];
function request({ service, op, args }) {
  assert.equal(service, "git");
  if (op === "cancelPreview") {
    assert.equal(args.id, pending.id);
    if (pending.failFirstStop) {
      pending.failFirstStop = false;
      throw Error("Stop failed");
    }
    pending.finish({ state: "ahead" });
    pending = undefined;
    return;
  }
  assert.equal(args.branch, branch);
  ops.push(op);
  if (op === "sendInspect") return scope();
  assert.equal(args.stamp, head());
  assert(args.approved);
  if (op === "sendSelection") {
    assert.deepEqual(args.paths, [scene]);
    return {
      files: [{ path: scene, size: readFileSync(join(repo, scene)).length }],
      token: "fixture",
    };
  }
  if (op === "sendCommit") {
    assert.equal(args.token, "fixture");
    assert.deepEqual(args.paths, [scene]);
    git("commit", "--only", "-m", args.message, "--", scene);
    return head();
  }
  if (op === "sendReview") {
    assert.match(args.id, /^history-/);
    if (hold)
      return new Promise(
        (finish) =>
          (pending = { id: args.id, preflight: !!args.preflight, finish }),
      );
    const range =
      relation === "behind"
        ? head() + ".." + pushed()
        : pushed() + ".." + head();
    const files = git(
      "log",
      "--no-ext-diff",
      "--no-textconv",
      "--format=",
      "--root",
      "--diff-merges=first-parent",
      "--name-only",
      "--no-renames",
      "-z",
      range,
      "--",
    )
      .split("\0")
      .filter(Boolean);
    const commits = git(
      "log",
      "--no-decorate",
      "--format=%H%x00%s",
      range,
      "--",
    )
      .split("\n")
      .filter(Boolean)
      .map((row) => {
        const [id, title] = row.split("\0");
        return { id, title };
      });
    return {
      summary: git("log", "-1", "--format=%s"),
      state: relation || (pushed() === head() ? "same" : "ahead"),
      target: pushed(),
      files,
      commits,
    };
  }
  if (op === "sendPush") {
    assert.match(args.id, /^send-/);
    assert.equal(args.target, pushed());
    return git(
      "push",
      "--no-follow-tags",
      "--recurse-submodules=check",
      "--",
      "origin",
      args.stamp + ":refs/heads/" + branch,
    );
  }
  if (op === "sendVerify") {
    if (interrupt) throw Error("Verification interrupted");
    if (pushed() !== args.stamp) throw Error("The team branch changed.");
    return scope();
  }
  if (op === "sendPull") {
    assert.equal(args.target, pushed());
    assert.equal(git("status", "--porcelain"), "");
    return git(
      "merge",
      "--ff-only",
      "--no-autostash",
      "--no-overwrite-ignore",
      args.target,
    );
  }
  throw Error("Unexpected operation " + op);
}

try {
  run(temp, "init", "--bare", "-b", branch, remote);
  run(temp, "init", "-b", branch, repo);
  git("config", "user.name", "Player");
  git("config", "user.email", "player@example.test");
  git("remote", "add", "origin", remote);
  assert.equal(
    git("remote", "get-url", "--all", "--", "origin"),
    git("remote", "get-url", "--push", "--all", "--", "origin"),
  );
  writeFileSync(join(repo, scene), "day");
  git("add", scene);
  git("commit", "-m", "Open restaurant");
  git(
    "push",
    "--no-follow-tags",
    "--recurse-submodules=no",
    "--",
    "origin",
    head() + ":refs/heads/" + branch,
  );
  git(
    "branch",
    "--set-upstream-to=refs/remotes/origin/" + branch,
    "--",
    branch,
  );
  const base = pushed();
  writeFileSync(join(repo, scene), "dusk");
  writeFileSync(join(repo, draft), "not ready");
  git("add", draft);
  await browserFixture("send-revision", async (p) => {
    await p.exposeFunction("request", request);
    const button = (name) => p.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const setup = (mode) => p.evaluate((m) => window.setup(m), mode);
    const posted = () => p.evaluate(() => window.posted);
    const snap = async (name) => {
      const dir = process.env.SHED_SCREENSHOTS;
      if (!dir) return;
      mkdirSync(dir, { recursive: true });
      await p
        .locator("dialog")
        .last()
        .screenshot({ path: dir + "/" + name + ".png" });
    };
    await setup("offline");
    await p.getByText(/Connect to the team server/).waitFor();
    await p.evaluate(() => window.online(true));
    const summaryField = p.getByLabel("What changed?");
    await summaryField.fill("Personal draft");
    await p.evaluate(() => window.online(false));
    await p.getByText(/Connect to the team server/).waitFor();
    assert(await summaryField.evaluate((e) => document.activeElement === e));
    assert.equal(await button("Review commit").count(), 0);
    await p.evaluate(() => window.online(true));
    await button("Review commit").waitFor();
    assert.equal(await summaryField.inputValue(), "Personal draft");
    assert.deepEqual(ops, ["sendInspect"]);
    ops.length = 0;
    await setup("private");
    await p.getByText(/Private chat/).waitFor();
    assert.deepEqual(ops, []);
    await p.evaluate(() => window.draft(true));
    await setup();
    await button("Open Files").waitFor();
    assert.deepEqual(ops, []);
    await p.evaluate(() => window.draft(false));
    await setup("different");
    await p.getByText(/different Git repository/).waitFor();
    assert.deepEqual(ops, ["sendInspect"]);
    await setup();
    assert(await button("Review commit").isDisabled());
    await p.getByRole("checkbox", { name: /dining room/ }).check();
    await p.getByLabel("What changed?").fill("Light the dining room at dusk");
    await snap("send-files");
    await click("Review commit");
    assert.equal(head(), base);
    async function stopReview(action, preflight) {
      hold = true;
      await click(action);
      await button("Stop check").waitFor();
      for (let i = 0; !pending && i < 100; i++) await p.waitForTimeout(20);
      assert.equal(pending?.preflight, preflight);
      await p.evaluate(async (id) => {
        await window.progress(id, 37);
        await window.progress("history-other", 99);
      }, pending.id);
      await p.getByText("Downloading history 37%").waitFor();
      if (!preflight) {
        await snap("send-history");
        pending.failFirstStop = true;
        await click("Stop check");
        await p.getByText(/Try stopping again/).waitFor();
      }
      await click("Stop check");
      await p.getByText(/History check stopped/).waitFor();
      assert.equal(pending, undefined);
      hold = false;
      assert.equal(pushed(), base);
      await click("Return to review");
    }
    await stopReview("Save and check Git", true);
    assert.equal(head(), base);
    assert(!ops.includes("sendCommit"));
    await click("Commit locally");
    await button("Check Git").waitFor();
    assert.notEqual(head(), base);
    assert.equal(pushed(), base);
    assert.equal(git("diff", "--cached", "--name-only"), draft);
    assert.equal(ops.filter((op) => op === "sendReview").length, 1);
    await stopReview("Check Git", false);
    await click("Check Git");
    await button("Push to Git").waitFor();
    await p.getByText(scene, { exact: true }).waitFor();
    await snap("send-push");
    await click("Push to Git");
    await click("Cancel");
    assert.equal(pushed(), base);
    await click("Push to Git");
    await click("Push now");
    await button("Share revision").waitFor();
    assert.equal(pushed(), head());
    assert.equal(run(remote, "ls-tree", "--name-only", "HEAD"), scene);
    assert.equal(git("diff", "--cached", "--name-only"), draft);
    assert.equal(await posted(), null);
    await p.setViewportSize({ width: 430, height: 840 });
    assert(
      await p
        .locator("dialog")
        .evaluate((el) => el.clientWidth >= el.scrollWidth),
    );
    await p
      .getByLabel(/What should teammates test/)
      .fill("Check the table lamps at dusk.");
    await snap("send-share");
    await click("Share revision");
    await p.waitForFunction(() => window.posted);
    const result = await posted();
    assert.equal(result.body, pushed());
    assert.equal(result.thread, undefined);
    assert.equal(result.handoffNote, "Check the table lamps at dusk.");
    assert(await p.evaluate(() => window.discovered));
    await setup();
    await click("Use last commit");
    await click("Check Git");
    await p.getByRole("checkbox", { name: /Include team chat/ }).check();
    await click("Share revision");
    await p.waitForFunction(() => window.posted);
    assert.equal((await posted()).thread, "chat");
    relation = "behind";
    await setup();
    await click("Use last commit");
    await click("Check Git");
    await button("Pull changes").waitFor();
    assert(await button("Pull changes").isDisabled());
    relation = "different";
    await setup();
    await click("Use last commit");
    await click("Check Git");
    await p.getByText("Both sides changed").waitFor();
    assert.equal(await button("Push to Git").count(), 0);
    assert.equal(await posted(), null);
    assert.equal(ops.filter((op) => op === "sendPush").length, 1);
    relation = "ahead";
    const tipBefore = pushed();
    writeFileSync(join(repo, scene), "sunset");
    await p.setViewportSize({ width: 1140, height: 830 });
    await setup();
    await p.getByRole("checkbox", { name: /dining room/ }).check();
    await p.getByLabel("What changed?").fill("Light the terrace at sunset");
    const note = p.getByLabel(/What should teammates test/);
    await note.fill("Can you read the menu outdoors?");
    await snap("send-update");
    await click("Review commit");
    relation = "behind";
    await click("Save and check Git");
    await p.getByText(/team branch changed. Your edits/).waitFor();
    assert.equal(head(), tipBefore);
    relation = "same";
    await click("Return to review");
    relation = "";
    await click("Save and check Git");
    await button("Send update").waitFor();
    assert.equal(pushed(), tipBefore);
    assert.notEqual(head(), tipBefore);
    assert.equal(await note.inputValue(), "Can you read the menu outdoors?");
    await snap("send-review");
    await p.evaluate(() => (window.rejected = true));
    await click("Send update");
    await click("Push and share");
    await p.getByText("Team access denied").waitFor();
    assert.equal(pushed(), tipBefore);
    await p.evaluate(() => (window.rejected = false));
    await click("Refresh branch");
    await click("Check Git");
    await click("Send update");
    await click("Cancel");
    assert.equal(await posted(), null);
    assert.equal(pushed(), tipBefore);
    await click("Send update");
    await click("Push and share");
    await p.waitForFunction(() => window.posted);
    assert.equal(pushed(), head());
    assert.equal((await posted()).body, head());
    assert.equal(
      (await posted()).handoffNote,
      "Can you read the menu outdoors?",
    );
    assert.equal((await posted()).thread, undefined);
    assert.equal(git("diff", "--cached", "--name-only"), draft);
    writeFileSync(join(repo, scene), "dawn");
    await setup();
    await p.getByRole("checkbox", { name: /dining room/ }).check();
    await p.getByLabel("What changed?").fill("Light the terrace at dawn");
    await note.fill("Can you see the door?");
    await click("Review commit");
    await click("Save and check Git");
    await click("Send update");
    interrupt = true;
    await click("Push and share");
    await p.getByText("Verification interrupted").waitFor();
    assert.equal(pushed(), head());
    assert.equal(await posted(), null);
    await p
      .getByText(/Pushed to Git. The team update has not been shared/)
      .waitFor();
    const pushes = ops.filter((op) => op === "sendPush").length;
    interrupt = false;
    await click("Return to review");
    await click("Share revision");
    await p.waitForFunction(() => window.posted);
    assert.equal((await posted()).body, head());
    assert.equal((await posted()).handoffNote, "Can you see the door?");
    assert.equal(ops.filter((op) => op === "sendPush").length, pushes);
    active = join(temp, "second");
    run(temp, "clone", remote, active);
    const advance = (name) => {
      writeFileSync(join(repo, scene), name);
      run(repo, "commit", "--only", "-m", name, "--", scene);
      run(repo, "push");
    };
    advance("Night");
    const previousMain = head();
    git("switch", "-c", "patio");
    git("config", "user.email", "player@example.test");
    git("config", "user.name", "Player");
    writeFileSync(join(active, "patio.gd"), "patio");
    git("add", "patio.gd");
    git("commit", "-m", "Add patio lights");
    assert.equal(
      git("ls-remote", "--heads", "--", "origin", "refs/heads/patio"),
      "",
    );
    const tip = git("ls-remote", "--", "origin", "HEAD", "refs/heads/*")
      .split("\n")
      .find((line) => line.endsWith("\tHEAD"))
      .split("\t")[0];
    assert.equal(tip, pushed());
    git(
      "fetch",
      "--progress",
      "--no-tags",
      "--no-prune",
      "--no-recurse-submodules",
      "--no-write-fetch-head",
      "--refmap=",
      "--",
      "origin",
      "HEAD",
    );
    assert.equal(git("rev-parse", "--verify", tip + "^{commit}"), tip);
    assert.equal(git("rev-parse", "origin/" + branch), previousMain);
    assert.equal(
      git("log", "--format=%s", head(), "--not", tip, "--"),
      "Add patio lights",
    );
    git("switch", branch);
    assert.equal(git("log", "--format=%s", head(), "--not", tip, "--"), "");
    git("fetch", "origin");
    relation = "behind";
    await setup();
    await click("Check Git");
    await click("Pull changes");
    assert.notEqual(head(), pushed());
    await click("Pull now");
    await button("Share revision").waitFor();
    assert.equal(head(), pushed());
    assert.equal(readFileSync(join(active, scene), "utf8"), "Night");
    await p
      .getByLabel(/What should teammates test/)
      .fill("Check ambient shadows.");
    advance("Morning");
    await click("Share revision");
    await p.getByText(/team branch changed/).waitFor();
    assert.equal(await posted(), null);
    await click("Return to review");
    assert.equal(
      await p.getByLabel(/What should teammates test/).inputValue(),
      "Check ambient shadows.",
    );
    console.log(
      "Bare Git push, selected commit, untouched staged file, explicit sharing, private, mismatched, dirty/diverged, clean fast-forward and stale remote guards passed.",
    );
  });
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
}
