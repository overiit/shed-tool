import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { desktop, gitFor, linuxTest, wait } from "./linux-harness.mjs";

const testScript = `const fs = require("node:fs");
const seats = Number(fs.readFileSync("capacity.txt", "utf8"));
fs.appendFileSync("checks.runs", seats + "\\n");
console.log("Loaded dinner service");
if (seats < 6) {
  console.error("Table too small: expected 6 seats, found " + seats);
  process.exitCode = 9;
} else {
  console.log("Dinner service passed with " + seats + " seats");
}
`;
const failure = "Table too small: expected 6 seats, found 4";
const success = "Dinner service passed with 8 seats";

await linuxTest(async (home) => {
  const repo = join(home, "Dinner service");
  const capacity = join(repo, "capacity.txt");
  const runs = join(repo, "checks.runs");
  const git = gitFor(home, repo);
  mkdirSync(repo);
  git("init", "-b", "main");
  writeFileSync(capacity, "6");
  writeFileSync(join(repo, "check.cjs"), testScript);
  writeFileSync(join(repo, ".gitignore"), "checks.runs\n");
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
  const head = git("rev-parse", "HEAD").trim();

  const bin = join(home, "bin");
  mkdirSync(bin);
  for (const name of ["codex", "claude"]) {
    writeFileSync(
      join(bin, name),
      `#!/bin/sh
case " $* " in
  *" --help "*) exit 1 ;;
  *" exec "*|*" --print "*) touch "$HOME/agent-attempt" ;;
esac
exit 1
`,
      { mode: 0o700 },
    );
  }
  process.env.PATH = bin + ":" + process.env.PATH;
  const { button, visible, fill, execute, approve, snap } = await desktop(
    home,
    repo,
  );
  const editor = '.sourceEditor .cm-content[aria-label="Edit capacity.txt"]';
  const terminal = '.terminalPanel:not([style*="display: none"])';
  const checks = 'dialog[open][aria-label="Project checks"]';
  const report = 'dialog[open][aria-label="Review run report"]';
  const draft = '.composer .draftFile button[title^="run-report-"]';
  const has = (label, selector, text) =>
    wait(label, () =>
      execute(
        (query, part) =>
          [...document.querySelectorAll(query)].some(
            (el) =>
              el.offsetWidth &&
              el.textContent.replace(/\s+/g, " ").includes(part),
          ),
        selector,
        text,
      ),
    );
  async function edit(from, to) {
    await button("Files", ".treeNav");
    await button("capacity.txt", ".fileEditor");
    await has("file contents", editor, from);
    await has("loaded file", ".sourceTools", "Saved on disk");
    await execute(
      (selector, text) => {
        const view = document.querySelector(selector);
        view.focus();
        const line = view.querySelector(".cm-line");
        const range = document.createRange();
        range.selectNodeContents(line);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand("insertText", false, text);
      },
      editor,
      to,
    );
    await has("unsaved edit", ".sourceTools", "Unsaved draft");
    assert.equal(readFileSync(capacity, "utf8"), from);
    await button("Save file (Ctrl+S)");
    await has("saved file", ".sourceTools", "Saved on disk");
    assert.equal(readFileSync(capacity, "utf8"), to);
    assert.equal(git("diff", "--name-only").trim(), "capacity.txt");
    assert.equal(git("diff", "--cached", "--name-only"), "");
    await button("Changes", ".treeNav");
    await visible('.scChange button[title="capacity.txt"]');
    await button("Chat", ".treeNav");
  }
  async function run(label, message, exit) {
    await button("Project checks");
    const tests = checks + ' section[aria-label="Tests"]';
    await has("check command", tests + " code", "node check.cjs");
    if (label === "Rerun tests")
      await has("stale result", tests + " .checkOutcome", "Out of date");
    await button(label, tests);
    await has(
      "terminal closed",
      terminal + ' [role="tab"][aria-selected="true"]',
      exit,
    );
    await has("test output", terminal + " .xterm-rows", message);
  }

  await edit("6", "4");
  await button("Project checks");
  await button("Set up tests", checks);
  await button("Enter a command");
  await fill("Action name", "Seating check");
  await fill("Shell command", "node check.cjs");
  await approve('dialog[open][aria-label="Review action"]', "Save shortcut");
  assert(!existsSync(runs));
  await run("Run tests", failure, "Exit 9");
  assert.equal(readFileSync(runs, "utf8"), "4\n");
  await visible(".statusBar .checkFailure");
  await snap("play-failure");
  await button("Review this run", terminal);
  await visible(report + ' textarea[aria-label="Run report text"]');
  const summary = await execute(
    () =>
      document.querySelector(
        '.runReport textarea[aria-label="Run report text"]',
      ).value,
  );
  assert(summary.includes("Local run: Seating check"));
  assert(summary.includes("Branch: main"));
  assert(summary.includes(head.slice(0, 12) + " / 1 changed file"));
  assert(summary.includes("Exit code: 9"));
  assert(!summary.includes(failure));
  assert(
    await execute(() => {
      const include = document.querySelector(".runReport input[type=checkbox]");
      if (
        !include ||
        include.checked ||
        document.querySelector(
          '.runReport textarea[aria-label="Output to include"]',
        )
      )
        return false;
      include.click();
      return true;
    }),
  );
  const output = '.runReport textarea[aria-label="Output to include"]';
  await visible(output);
  const text = await execute(
    (query) => document.querySelector(query).value,
    output,
  );
  assert(text.includes(failure) && text.includes("Loaded dinner service"));
  await fill("Output to include", failure);
  await snap("play-report");
  await approve(report, "Attach to chat");
  await visible(draft);
  assert(await execute(() => !document.querySelector(".feed article")));
  await snap("play-draft");
  await execute((query) => document.querySelector(query).click(), draft);
  await has("attached output", "dialog.mediaDialog .cm-content", failure);
  assert(
    await execute(() => {
      const body = document.querySelector(
        "dialog.mediaDialog .cm-content",
      ).textContent;
      return (
        body.includes("Exit code: 9") && !body.includes("Loaded dinner service")
      );
    }),
  );
  await button("Close", "dialog.mediaDialog");
  await edit("4", "8");
  await run("Rerun tests", success, "Done");
  await has("successful check", ".statusBar .checksButton", "1 of 2 passed");
  assert.equal(readFileSync(runs, "utf8"), "4\n8\n");
  assert.equal(git("rev-parse", "HEAD").trim(), head);
  assert.equal(git("status", "--porcelain"), " M capacity.txt\n");
  await visible(draft);
  await wait("passing result without failure badge", () =>
    execute(
      () => !document.querySelector(".feed article,.statusBar .checkFailure"),
    ),
  );
  await snap("play-passed");
  assert(!existsSync(join(home, "agent-attempt")));
  console.log(
    "Edited tracked file, ran approved test, attached selected output without sending and passed on retry",
  );
});
