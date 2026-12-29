import assert from "node:assert/strict";
import { browserFixture } from "./browser-fixture.mjs";

await browserFixture("build-help", async (p) => {
  const display = (text, output = [], contact) =>
    p.evaluate((args) => window.display(args), { text, output, contact });
  const hint = p.getByRole("region", { name: "Next step" });
  const snap = (name) =>
    p
      .locator("main > section")
      .screenshot({ path: ".context/screens/" + name + ".png" });
  const visit = async (page) => {
    await hint.getByRole("button", { name: "Open " + page }).click();
    assert.equal(await p.evaluate(() => window.opened), page);
  };
  await display("Export for Windows exited with code 1", [
    "'godot.exe' is not recognized as an internal or external command",
    "Private details",
  ]);
  await hint.getByText("The runner may be missing Godot").waitFor();
  await snap("runner-tool");
  await visit("Runners");
  await hint
    .getByRole("button", { name: "Copy guidance without logs" })
    .click();
  const text = await p.evaluate(() => window.copied);
  assert.match(text, /Godot/);
  assert.doesNotMatch(text, /Private|Kitchen|godot.exe|Export for Windows/);
  await display(
    "Commit unavailable on runner. Push the branch or update its checkout first.",
  );
  await visit("Changes");
  await p.setViewportSize({ width: 400, height: 680 });
  await display("Export failed", ["Cannot find module '/demo/build.js'"]);
  await visit("Files");
  assert(await hint.evaluate((el) => el.clientWidth >= el.scrollWidth));
  await snap("runner-missing-file");
  await display(
    "Build ZIP unavailable. Build output missing: release/windows. Check the command and output path.",
  );
  await hint.getByText(/Check where/).waitFor();
  await snap("runner-output");
  await display("Lost contact with server", [], "unknown");
  await p.getByText("Outcome unknown").waitFor();
  assert.equal(await hint.count(), 0);
  console.log(
    "Runner help passed: no copied logs, device, file and changes navigation, unknown job and narrow screen",
  );
});
