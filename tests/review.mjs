import { desktop } from "./harness.mjs";
import { strict as assert } from "node:assert";
if (!process.argv.includes("--live"))
  throw Error("Pass --live to use authenticated CLI sessions.");
await desktop(
  "review",
  async ({ p, label, title, btn, snap, git }) => {
    const status = git("status", "--porcelain");
    await title("Read-only review");
    await title("Agent and model");
    await btn("Claude Code default");
    await label("Message").fill(
      "Read only card-asd.gd in this test checkout and report the current speed value. No changes. Answer with SPEED followed by that number.",
    );
    await title("Send");
    const row = p.locator(".feed article").nth(1);
    await row
      .locator(".answer")
      .or(row.getByText("Request failed", { exact: true }))
      .waitFor({ timeout: 110000 });
    await snap("live-review");
    assert.match(await row.locator(".prose").innerText(), /SPEED\D{0,8}10/i);
    assert.equal(git("status", "--porcelain"), status);
    console.log("Live read-only Claude review passed");
    await title("Agent and model");
    await btn("Codex default");
    await label("Message").fill(
      "Read only the supplied chat history, no tools. What value did the previous reviewer report? Reply with PREVIOUS followed by that number.",
    );
    await title("Send");
    const next = p.locator(".feed article").nth(3);
    await next
      .locator(".answer")
      .or(next.getByText("Request failed", { exact: true }))
      .waitFor({ timeout: 110000 });
    await snap("live-switch");
    assert.match(
      await next.locator(".prose").innerText(),
      /PREVIOUS\D{0,8}10/i,
    );
    assert.equal(git("status", "--porcelain"), status);
    console.log("Live read-only switch to Codex passed");
    await title("Agent and model");
    await btn("Claude Code default");
    await label("Message").fill(
      "Read only the supplied conversation. Repeat the last assistant's complete two-word answer verbatim without using tools.",
    );
    await title("Send");
    const back = p.locator(".feed article").nth(5);
    await back
      .locator(".answer")
      .or(back.getByText("Request failed", { exact: true }))
      .waitFor({ timeout: 110000 });
    await snap("live-return");
    assert.match(
      await back.locator(".prose").innerText(),
      /PREVIOUS\D{0,8}10/i,
    );
    assert.equal(git("status", "--porcelain"), status);
    console.log("Live read-only return to Claude passed");
  },
  true,
);
