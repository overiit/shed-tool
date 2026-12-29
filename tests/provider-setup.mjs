import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { browserFixture } from "./browser-fixture.mjs";

await browserFixture("provider-setup", async (p) => {
  const codex = p.getByRole("region", { name: "Codex", exact: true });
  const claude = p.getByRole("region", { name: "Claude Code", exact: true });
  const click = (locator, name) =>
    locator.getByRole("button", { name, exact: true }).click();
  const calls = (op) =>
    p.evaluate((op) => window.calls.filter((a) => a.op === op), op);
  const snap = async (name) => {
    const dir = process.env.SHED_SCREENSHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await p
      .locator("dialog")
      .last()
      .screenshot({ path: dir + "/" + name + ".png" });
  };
  await codex.getByText("Tool unavailable").waitFor();
  await claude.getByText("Sign in needed").waitFor();
  assert.equal((await calls("connectionTest")).length, 0);
  assert.equal((await calls("web")).length, 0);
  assert(await codex.getByRole("button", { name: "Add profile" }).isDisabled());
  assert(await claude.getByRole("button", { name: "Sign in" }).isVisible());
  await snap("provider-setup");
  await click(codex, "Codex setup guide");
  assert.equal(
    (await calls("web"))[0].args.path,
    "https://developers.openai.com/codex/cli/",
  );
  await p.evaluate(() => {
    window.statuses.codex = window.ready;
    window.statuses.claude = { ...window.ready, version: "Claude Code 2.1" };
  });
  await click(claude, "Check again");
  await codex.getByText("Signed in").waitFor();
  await p.getByLabel("Codex profile").selectOption("studio");
  await click(codex, "Test connection");
  await p.getByText(/incur charges/).waitFor();
  await p.getByText(/Codex \/ studio/).waitFor();
  await snap("provider-consent");
  await click(p, "Cancel");
  assert.equal((await calls("connectionTest")).length, 0);
  await click(codex, "Test connection");
  await click(p, "Send test message");
  await codex.getByText("Reply received").waitFor();
  const sent = (await calls("connectionTest"))[0].args;
  assert.equal(sent.profile, "studio");
  assert.equal(sent.provider, "codex");
  assert.equal(sent.message, "Reply only with Ready. Do not use tools.");
  assert.deepEqual(Object.keys(sent).sort(), [
    "approved",
    "id",
    "message",
    "profile",
    "provider",
  ]);
  await snap("provider-connected");
  await p.evaluate(
    () => (window.failed = { error: "Check your plan or usage limits." }),
  );
  await click(claude, "Test connection");
  await click(p, "Send test message");
  await claude.getByText(/usage limits/).waitFor();
  assert.equal(
    await claude.getByRole("button", { name: "Sign in again" }).count(),
    0,
  );
  await p.evaluate(
    () => (window.failed = { error: "Check your sign-in.", signIn: true }),
  );
  await click(claude, "Test connection");
  await click(p, "Send test message");
  await click(claude, "Sign in again");
  await click(p, "Cancel");
  await p.evaluate(() => (window.hold = true));
  await click(codex, "Test connection");
  await click(p, "Send test message");
  await click(codex, "Stop test");
  await codex.getByText(/Test stopped/).waitFor();
  assert.equal((await calls("cancel")).length, 2);
  assert.equal(
    (await calls("cancel"))[0].args.id,
    (await calls("connectionTest")).at(-1).args.id,
  );
  await p.evaluate(() => {
    window.statuses.codex = {
      ...window.ready,
      authChecked: false,
      loggedIn: false,
    };
    window.statuses.claude = {
      ...window.ready,
      version: "Claude Code 2.1",
      testMessage: undefined,
      missingFlags: ["--restricted"],
    };
  });
  await click(codex, "Check again");
  await codex.getByText("Sign-in unknown").waitFor();
  await claude.getByText("Update required").waitFor();
  assert(
    await codex.getByRole("button", { name: "Sign in again" }).isVisible(),
  );
  assert.equal(
    await claude.getByRole("button", { name: "Test connection" }).count(),
    0,
  );
  await p.setViewportSize({ width: 440, height: 820 });
  assert(
    await p
      .locator(".prefBody")
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
  );
  await snap("provider-narrow");
  await p.evaluate(() => {
    window.display("project");
    window.statuses.claude = null;
  });
  await click(p, "Check agent setup");
  await claude.getByText("Check failed").waitFor();
  assert.equal((await calls("connectionTest")).length, 4);
  console.log(
    "Missing, sign-in, upgrade, consent, profile switch, reply, quota, cancellation, narrow layout and project setup passed.",
  );
});
