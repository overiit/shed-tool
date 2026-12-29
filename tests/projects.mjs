import { desktop, freePort } from "./harness.mjs";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
await desktop(
  "projects",
  async ({ p, btn, label, title, tmp, repo, snap, git }) => {
    const second = join(tmp, "Studio");
    execFileSync("git", ["clone", "-q", repo, second]);
    git("worktree", "add", "-b", "lighting", join(tmp, "Lighting"));
    await title("Refresh");
    await p.locator(".branchrow").filter({ hasText: "lighting" }).click();
    const active = (text) =>
      p.locator(".top[aria-label=" + JSON.stringify(text) + "]").waitFor();
    await active("Demo kitchen / lighting");
    const port = await freePort();
    await btn("Settings");
    await btn("Host sync");
    await p.getByText("Manual terminal server").click();
    await label("Port").fill(String(port));
    await btn("Start sync server");
    await p
      .locator(".xterm-rows")
      .getByText(/owner key/)
      .first()
      .waitFor();
    await btn("Hide");
    await title("New chat");
    await label("Message").fill("Review kitchen lighting");
    await title("Send");
    const live = p.getByText("Planning first pass.", { exact: true });
    await live.waitFor();
    await title("Switch project");
    await p.getByText("More projects").first().click();
    await label("Project folder").fill(second);
    await btn("Open project");
    await btn("Skip setup");
    assert.ok((await fetch("http://127.0.0.1:" + port)).status);
    await label("Message").fill("Inspect the menu layout");
    await title("Send");
    await live.waitFor();
    await p.locator(".agentTrigger").getByText("2 running").waitFor();
    await label("Message").fill("Review the price labels");
    await label("Message").press("Enter");
    await p.locator(".messageQueue").waitFor();
    await label("Message").fill("Check the ingredient list");
    const studio = p.locator(".agentGroup").filter({ hasText: "Studio" });
    const returnToChat = async () => {
      await p.keyboard.press("Control+Shift+a");
      const link = p
        .locator(".agentGroup")
        .filter({ hasText: "Demo kitchen" })
        .locator("button")
        .filter({ hasText: "lighting" });
      await link.waitFor();
      if (await studio.count()) {
        await studio.getByText("1 queued").waitFor();
        await p.locator(".toast").waitFor({ state: "hidden" });
        await snap("agent-menu");
      }
      assert(await link.evaluate((b) => b === document.activeElement));
      await p.keyboard.press("Enter");
      await active("Demo kitchen / lighting");
    };
    await returnToChat();
    await live.waitFor();
    await title("Terminal");
    await p
      .locator(".xterm-rows")
      .getByText(/owner key/)
      .first()
      .waitFor();
    await btn("Hide");
    await title("Back");
    await active("Studio / main");
    await label("Message").waitFor();
    await live.waitFor();
    assert.equal(
      await label("Message").inputValue(),
      "Check the ingredient list",
    );
    await returnToChat();
    writeFileSync(join(tmp, "fail-menu"), "fail");
    await p
      .locator(".agentTrigger")
      .getByText(/1 to review/)
      .waitFor();
    await title("Agent activity");
    await studio.getByText(/Failed/).waitFor();
    await studio.getByText("1 paused").waitFor();
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await active("Studio / main");
    await title("Resume queue");
    await p
      .getByText("Queued turn complete.", { exact: false })
      .first()
      .waitFor();
    writeFileSync(join(tmp, "finish-project"), "done");
    await p.locator(".agentTrigger").getByText("1 finished").waitFor();
    await returnToChat();
    await p.getByText("Background turn complete.", { exact: true }).waitFor();
    await p.locator(".agentTrigger").waitFor({ state: "hidden" });
    await p.locator(".branchrow").filter({ hasText: "main" }).click();
    await active("Demo kitchen / main");
    await title("Switch project");
    await p.getByText("More projects").first().click();
    await label("Project folder").fill(join(tmp, "Lighting"));
    await btn("Open project");
    await active("Demo kitchen / lighting");
    console.log(
      "Background agent, exact chat, terminal and completion verified",
    );
  },
);
