import { readFileSync } from "node:fs";
import { join } from "node:path";
import { desktop } from "./harness.mjs";
import assert from "node:assert/strict";
await desktop("accounts", async ({ p, btn, snap, tmp }) => {
  await btn("Settings");
  await btn("AI accounts");
  const area = p.locator(".prefBody");
  for (const index of [0, 1]) {
    const profile = area.locator("select").nth(index);
    for (const name of ["personal", "work"]) {
      await area
        .getByRole("button", { name: "Add profile" })
        .nth(index)
        .click();
      await area.getByPlaceholder("studio").fill(name);
      await btn("Create and sign in");
      await area.getByText("Account updated.").waitFor();
      const provider = index ? "claude" : "codex";
      assert.equal(
        readFileSync(
          join(tmp, "accounts", provider, "account-" + name, "fixture-login"),
          "utf8",
        ),
        provider,
      );
      assert.equal(await profile.inputValue(), name);
      await area.getByRole("button", { name: "Close", exact: true }).click();
    }
    await profile.selectOption("personal");
    await p.waitForFunction(
      (i) =>
        document.querySelectorAll(".prefBody select")[i].value === "personal",
      index,
    );
    const section = area.getByRole("region", {
      name: index ? "Claude Code" : "Codex",
      exact: true,
    });
    await section.getByRole("button", { name: "Test connection" }).click();
    await btn("Send test message");
    await section.getByText("Reply received").waitFor();
  }
  await snap("accounts");
  console.log("Two isolated CLI fixture profiles per provider completed");
});
