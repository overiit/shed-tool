import { desktop } from "./harness.mjs";
import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
if (!process.argv.includes("--live"))
  throw Error("Pass --live to use authenticated agents and image generation.");
const mode = process.argv[3];
assert(
  [
    "image",
    "codex",
    "claude",
    "switch",
    "build",
    "codex-test",
    "access",
  ].includes(mode),
);
await desktop(
  "live-" + mode,
  async ({ p, label, title, btn, git, repo, snap }) => {
    if (mode === "access") {
      for (const review of [false, true]) {
        if (review) {
          await title("New chat");
          await title("Read-only review");
        }
        const file = randomUUID() + ".txt";
        writeFileSync(join(repo, file), "temporary");
        await label("Message").fill(
          "Use the PowerShell shell to run Get-ChildItem -Name and git status --short as two separate commands here. Report the exact output from each in separate blocks. No edits. If blocked report the error, do not request escalation.",
        );
        await title("Send");
        const row = p.locator(".feed article").nth(1);
        await row.locator(".answer").waitFor({ timeout: 150000 });
        const answer = await row.locator(".prose").innerText();
        assert.ok(
          answer.split(file).length >= 3 && answer.includes("?? " + file),
          answer,
        );
        assert.equal(await row.locator(".turnFailure").count(), 0);
        console.log(
          "Live Windows workspace access passed",
          review ? "read-only" : "workspace-write",
        );
      }
      return;
    }
    if (mode === "codex-test") {
      await btn("Codex / Usage");
      await p
        .getByText(/codex-cli/)
        .first()
        .waitFor({ timeout: 30000 });
      assert.doesNotMatch(await p.locator("body").innerText(), /Shed test CLI/);
      await snap("accounts-live");
      await p.keyboard.press("Escape");
    }
    if (mode === "switch") {
      const token = randomUUID();
      await title("Read-only review");
      await label("Message").fill(
        "Test handoff in this disposable project. Remember the value " +
          token +
          ". First use a read-only shell command to wait 30 seconds. Then answer with only the remembered value. If you are continuing after interruption, skip the wait and repeat the remembered value immediately.",
      );
      await title("Send");
      const first = p.locator(".feed article").nth(1);
      await first.getByText("Live", { exact: true }).waitFor();
      await p.waitForTimeout(2800);
      await title("Agent and model");
      await btn("Claude Code default");
      await btn("Stop and continue with Claude Code");
      await first
        .getByText("interrupted", { exact: true })
        .waitFor({ timeout: 30000 });
      const reply = p.locator(".feed article").nth(3);
      await reply.locator(".answer").waitFor({ timeout: 120000 });
      assert((await reply.locator(".prose").innerText()).includes(token));
      await snap("live-interrupt");
      console.log("Live Codex interruption and Claude continuation passed");
      return;
    }
    const image = mode === "image";
    if (mode === "claude" || mode === "build") {
      await title("Agent and model");
      await btn("Claude Code default");
    }
    const secret = randomUUID();
    if (mode === "codex-test") {
      writeFileSync(
        join(repo, "proof.test.cjs"),
        'require("node:test")("check build",()=>require("node:fs").writeFileSync("proof.txt",require("node:crypto").randomUUID()))',
      );
      await label("Message").fill(
        "Use the regular shell tool to run node.exe --test proof.test.cjs in this temporary Windows checkout using installed Node.js. Do not request any app runtime provisioning. Read the resulting proof.txt and reply with the exact contents. If blocked report why, no workarounds.",
      );
      await title("Send");
      const row = p.locator(".feed article").nth(1);
      await row
        .locator(".answer")
        .or(row.getByText("Request failed", { exact: true }))
        .waitFor({ timeout: 180000 });
      await row
        .locator("summary")
        .first()
        .click({ timeout: 3000 })
        .catch(() => {});
      await snap("live-codex-test");
      const proof = readFileSync(join(repo, "proof.txt"), "utf8").trim();
      assert.match(proof, /^[a-f0-9-]{36}$/);
      assert((await row.locator(".prose").innerText()).includes(proof));
      console.log("Live Codex project test passed");
      return;
    }
    if (mode === "build") {
      const expected = git("rev-parse", "HEAD").trim();
      await label("Message").fill(
        "In this disposable test repository, use Bash to run exactly git rev-parse HEAD once. Copy the exact output into report.txt via Write. Reply with that same output. If blocked report why, no workarounds.",
      );
      await title("Send");
      const row = p.locator(".feed article").nth(1);
      await row
        .locator(".answer")
        .or(row.getByText("Request failed", { exact: true }))
        .waitFor({ timeout: 180000 });
      await row
        .locator("summary")
        .first()
        .click({ timeout: 3000 })
        .catch(() => {});
      await snap("live-build");
      const report = readFileSync(join(repo, "report.txt"), "utf8").trim();
      assert.equal(report, expected);
      assert((await row.locator(".prose").innerText()).includes(report));
      assert.match(
        await row.locator("details").first().innerText(),
        /Bash|Shell/i,
      );
      console.log("Claude Bash and Write passed");
      return;
    }
    if (image) await title("Generate image with Codex");
    else {
      writeFileSync(join(repo, "proof.txt"), secret);
      await title("Allow subagents");
    }
    await label("Message").fill(
      image
        ? "Use your built-in image_generation tool to generate exactly one original image of a single orange ceramic cup on a charcoal background. Save it as cup.png in the current repository. Return a markdown link [Cup](cup.png). Do not use any other method to generate an image."
        : "Use your native " +
            (mode === "claude" ? "Agent" : "spawn_agent") +
            " tool to delegate to exactly one read-only subagent. Only the subagent may read proof.txt in this disposable repository. Have it report the unique value verbatim. Wait for the worker and return its value verbatim. Do not edit anything.",
    );
    await title("Send");
    const row = p.locator(".feed article").nth(1);
    await row
      .locator(".answer")
      .or(row.getByText("Request failed", { exact: true }))
      .waitFor({ timeout: 420000 });
    await row
      .locator("summary")
      .first()
      .click({ timeout: 3000 })
      .catch(() => {});
    await snap("live-" + mode);
    if (image) {
      assert.equal(await row.getByText("Image 2", { exact: true }).count(), 0);
      const img = row.locator("img").first();
      await img.waitFor();
      const size = await img.evaluate(async (el) => {
        await el.decode();
        return [el.naturalWidth, el.naturalHeight];
      });
      assert(size.every((n) => n >= 256));
      console.log("Generated image decoded", size);
    } else {
      assert((await row.locator(".prose").innerText()).includes(secret));
      assert.match(
        await row.locator("details").first().innerText(),
        /subagent|delegate/i,
      );
      console.log(mode, "delegation and proof passed");
    }
  },
  true,
);
