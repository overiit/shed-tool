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
    await label("Message").fill("Queue fixture start");
    await title("Send");
    const live = p.getByText("Planning first pass.", { exact: true });
    await live.waitFor();
    await title("Switch project");
    await p.getByText("More projects").first().click();
    await label("Project folder").fill(second);
    await btn("Open project");
    await btn("Skip setup");
    assert.ok((await fetch("http://127.0.0.1:" + port)).status);
    await label("Message").fill("Queue fixture start");
    await title("Send");
    await live.waitFor();
    await p.locator(".agentTrigger").getByText("2 running").waitFor();
    const returnToChat = async () => {
      await title("Agent activity");
      const link = p
        .locator(".agentMenu > button")
        .filter({ hasText: "Demo kitchen / lighting" });
      await link.waitFor();
      await snap("agent-menu");
      await link.click();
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
    await title("Switch project");
    await p
      .locator(".projectMenu button")
      .filter({ hasText: "Studio" })
      .first()
      .click();
    await active("Studio / main");
    await label("Message").waitFor();
    await live.waitFor();
    writeFileSync(join(tmp, "finish-project"), "done");
    await p.getByText("Background turn complete.", { exact: true }).waitFor();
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
