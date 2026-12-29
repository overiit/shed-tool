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

const temp = mkdtempSync(join(tmpdir(), "shed-resume-"));
const remote = join(temp, "Bistro.git");
const sender = join(temp, "sender");
const local = join(temp, "main");
const tree = join(temp, "lighting");
const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      HOME: temp,
      GIT_CONFIG_GLOBAL: join(temp, "none"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_ALLOW_PROTOCOL: "file",
      GIT_TERMINAL_PROMPT: "0",
    },
  }).trim();
const at = (path) => git(path, "rev-parse", "HEAD");
const push = (text) => {
  writeFileSync(join(sender, "light.gd"), text);
  git(sender, "commit", "-am", text);
  git(sender, "push", "origin", "lighting");
  return at(sender);
};
const ops = [];
let offline = false;
function request({ service, root, op, args }) {
  assert.equal(service, "git");
  const path = join(temp, root.slice(1));
  ops.push(op);
  if (op === "sharedRevision") {
    assert.equal(args.name, "lighting");
    if (!offline) git(local, "fetch", "origin");
    const pushed = git(local, "rev-parse", "origin/lighting");
    const head = git(local, "branch", "--list", "lighting")
      ? at(tree)
      : undefined;
    const target = args.expected;
    git(local, "merge-base", "--is-ancestor", target, pushed);
    return {
      source: offline ? "offline" : "live",
      remote: "origin",
      target,
      pushed,
      local: head,
      path: head ? "/lighting" : undefined,
      summary: git(local, "log", "-1", "--format=%s", target),
      localSummary: head ? git(tree, "log", "-1", "--format=%s") : "",
      dirty: !!head && !!git(tree, "status", "--porcelain"),
      relation: !head
        ? "new"
        : head === target
          ? "same"
          : git(local, "merge-base", head, target) === head
            ? "behind"
            : "ahead",
      count: 1,
    };
  }
  if (op === "worktree") {
    const destination = join(temp, args.name);
    if (args.expected) {
      assert.equal(args.base, "origin/lighting");
      assert.equal(args.expected, git(remote, "rev-parse", "lighting"));
    } else assert.match(args.base, /^[a-f0-9]{40}$/);
    git(
      local,
      "worktree",
      "add",
      "-b",
      args.name,
      "--",
      destination,
      args.base,
    );
    return { path: "/" + args.name };
  }
  if (op === "status")
    return {
      head: at(path),
      branch: git(path, "branch", "--show-current"),
      changes: git(path, "status", "--porcelain") ? [{}] : [],
      branches: git(local, "branch", "--format=%(refname:short)")
        .split(/\r?\n/)
        .map((name) => ({ name })),
    };
  if (op === "advanceShared") {
    assert.equal(args.local, at(tree));
    assert.equal(args.target, git(remote, "rev-parse", "lighting"));
    assert.equal(git(tree, "status", "--porcelain"), "");
    return git(
      tree,
      "merge",
      "--ff-only",
      "--no-autostash",
      "--no-overwrite-ignore",
      args.target,
    );
  }
  throw Error("Unexpected " + op);
}
try {
  git(temp, "init", "--bare", "-b", "main", remote);
  git(temp, "init", "-b", "main", sender);
  git(sender, "config", "user.name", "Robin");
  git(sender, "config", "user.email", "robin@example.test");
  git(sender, "remote", "add", "origin", remote);
  writeFileSync(join(sender, "light.gd"), "Morning");
  git(sender, "add", "light.gd");
  git(sender, "commit", "-m", "Morning");
  git(sender, "push", "origin", "main");
  git(temp, "clone", remote, local);
  const main = at(local);
  writeFileSync(join(local, "light.gd"), "Local change");
  git(sender, "switch", "-c", "lighting");
  const first = push("Add window lights");
  await browserFixture("resume-revision", async (p) => {
    await p.exposeFunction("request", request);
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    const expectNo = (name) =>
      p
        .getByRole("button", { name, exact: true })
        .waitFor({ state: "detached" });
    const dialog = p.locator("dialog[open]");
    const setup = async (sha, chat = false) => {
      await p.evaluate(([sha, chat]) => window.setup(sha, chat), [sha, chat]);
      await p
        .locator(".handoffResume code")
        .getByText(sha.slice(0, 8))
        .waitFor();
      assert.equal(await p.getByText("Not shared").count(), 0);
    };
    const open = async () => {
      await click("Continue from revision");
      await p.locator(".revisionCompare").waitFor();
    };
    const result = async () => {
      await p.waitForFunction(() => window.result);
      return p.evaluate(() => window.result);
    };
    const snap = async (name, el = p.locator(".teamView")) => {
      const dir = process.env.SHED_SCREENSHOTS;
      if (!dir) return;
      mkdirSync(dir, { recursive: true });
      await el.screenshot({ path: join(dir, "resume-" + name + ".png") });
    };
    await p.setViewportSize({ width: 980, height: 680 });
    await setup(first);
    await snap("workspace");
    await open();
    await snap("checkout", dialog);
    assert.deepEqual(ops, ["sharedRevision"]);
    await dialog.getByRole("button", { name: "Get workspace" }).click();
    assert.equal((await result()).path, "/lighting");
    assert.equal(at(tree), first);
    assert.equal(
      git(tree, "rev-parse", "--abbrev-ref", "@{upstream}"),
      "origin/lighting",
    );
    assert.equal(at(local), main);
    const later = push("Warm evening tables");
    await setup(later);
    await open();
    await p.evaluate(() => window.draft(true));
    await click("Update and open");
    await p.getByText(/Save or discard your draft/).waitFor();
    assert.equal(ops.includes("advanceShared"), false);
    await click("Check again");
    await p.getByText("Unsaved draft in Files").waitFor();
    await expectNo("Update and open");
    await snap("draft", dialog);
    await p.evaluate(() => window.draft(false));
    await click("Check again");
    await click("Update and open");
    assert.equal((await result()).path, "/lighting");
    assert.equal(at(tree), later);
    await setup(later);
    await open();
    await p.evaluate(() => window.removeHandoff());
    await p.getByText(/This revision changed/).waitFor();
    await expectNo("Open workspace");
    await click("Cancel");
    writeFileSync(join(tree, "light.gd"), "Keep these changes");
    git(local, "branch", "lighting-review", main);
    offline = true;
    await p.setViewportSize({ width: 435, height: 830 });
    await setup(first, true);
    await snap("compact");
    await open();
    await p.getByText(/Cannot reach origin/).waitFor();
    assert(await dialog.evaluate((el) => el.clientWidth >= el.scrollWidth));
    await snap("offline", dialog);
    await click("Open separate copy");
    const copy = await result();
    assert.equal(copy.path, "/lighting-review-2");
    assert.deepEqual(copy.copied, ["Try it with a table by the window."]);
    assert.equal(at(join(temp, "lighting-review-2")), first);
    assert.equal(git(local, "rev-parse", "lighting-review"), main);
    assert.equal(at(tree), later);
    assert.equal(
      readFileSync(join(tree, "light.gd"), "utf8"),
      "Keep these changes",
    );
    assert.equal(readFileSync(join(local, "light.gd"), "utf8"), "Local change");
    assert.equal(git(remote, "rev-parse", "lighting"), later);
    await setup(later, "missing");
    await open();
    await p.getByText(/Chat attachments are still missing/).waitFor();
    await click("Open separate copy");
    const files = await result();
    assert.equal(files.thread, undefined);
    assert.equal(files.path, "/lighting-review-3");
    assert.equal(at(join(temp, "lighting-review-3")), later);
    await setup(first, true);
    await open();
    await dialog
      .getByLabel("Include shared chat in the separate copy")
      .uncheck();
    await click("Open separate copy");
    const skipped = await result();
    assert.equal(skipped.thread, undefined);
    assert.equal(skipped.path, "/lighting-review-4");
    assert.equal(at(join(temp, "lighting-review-4")), first);
    await setup(later, true);
    await open();
    await p.evaluate(() => {
      const { invoke } = window.__TAURI_INTERNALS__;
      window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
        const reply = await invoke(cmd, args);
        if (args.op === "worktree") window.removeHandoff();
        return reply;
      };
    });
    await click("Open separate copy");
    await dialog.getByText(/Created lighting-review-5 in/).waitFor();
    assert.equal(await p.evaluate(() => window.result), null);
    assert.equal(at(join(temp, "lighting-review-5")), later);
    console.log(
      "Pinned checkout, draft protection, stale handoff, safe update and offline copy passed",
    );
  });
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
