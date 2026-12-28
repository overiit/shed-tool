import { strict as assert } from "node:assert";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  writeFileSync,
  copyFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
if (process.argv[2] !== "--live")
  throw Error("Pass --live to use authenticated Codex and Claude Code.");
const lead = process.argv[3] || "codex";
assert(["codex", "claude"].includes(lead));
const edit = process.argv.includes("--edit");
const other = lead === "codex" ? "Claude Code" : "Codex";
const dir = mkdtempSync(join(tmpdir(), "shed-delegation-"));
const worker = "shed-agent" + (process.platform === "win32" ? ".exe" : "");
try {
  copyFileSync(
    resolve(process.env.SHED_WORKER || "src-tauri/target/debug/" + worker),
    join(dir, worker),
  );
  const root = join(dir, "sandbox");
  execFileSync("git", ["init", "--quiet", root]);
  const source = "def serving_count(orders):\n    return len(orders) - 1\n";
  writeFileSync(join(root, "servings.py"), source);
  const request = {
    id: crypto.randomUUID(),
    provider: lead,
    effort: "low",
    webSearch: "disabled",
    readOnly: !edit,
    subagents: true,
    prompt: edit
      ? "First fix servings.py by removing the trailing subtraction so serving_count([1]) returns 1. Then delegate review of your edit to " +
        other +
        " via Shed. Ask for the phrase kitchen-wren with their result. After review, give me their result including kitchen-wren. Do not edit again."
      : "Delegate a read-only review of servings.py to " +
        other +
        " via Shed's cross-provider call. Give the specialist the requirement that serving_count([1]) should return 1, and ask them to include the phrase kitchen-wren with their finding. Do not review the file yourself or invoke other shells or agents. After they respond, give me their finding and phrase in one sentence. Do not make edits. Do not add any suggestions.",
  };
  const proc = Bun.spawn([join(dir, worker), "--repo", root], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  proc.stdin.write(JSON.stringify(request) + "\n");
  await proc.stdin.flush();
  const timer = setTimeout(() => proc.stdin.end(), 180000);
  const stdout = await new Response(proc.stdout).text();
  await proc.exited;
  clearTimeout(timer);
  const events = stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const replies = events.filter(
    (e) =>
      e.type === "subagent" &&
      e.status === "completed" &&
      e.text.startsWith(other + ":"),
  );
  const final = events.at(-1)?.result;
  assert(
    replies.length > 0,
    JSON.stringify(
      events.map((e) => [e.type, e.status, e.text?.slice(0, 200)]),
    ),
  );
  assert.match(replies[0].text, /kitchen-wren/i);
  assert.match(final.text, /kitchen-wren/i);
  assert.doesNotMatch(final.text, /SHED_DELEGATE/);
  assert.equal(
    readFileSync(join(root, "servings.py"), "utf8"),
    edit ? source.replace(" - 1", "") : source,
  );
  if (edit)
    assert.ok(
      events
        .slice(
          0,
          events.findIndex(
            (e) => e.type === "subagent" && e.status === "requested",
          ),
        )
        .some((e) => e.type !== "text" && e.text?.includes("servings.py")),
    );
  console.log(
    "Live delegation passed",
    lead,
    other,
    events.filter((e) => e.type === "usage").length,
    "usage events",
  );
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 6 });
}
