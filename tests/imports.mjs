import { desktop } from "./harness.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

await desktop("imports", async ({ p, btn, title, label, tmp }) => {
  const folder = join(tmp, "palette");
  mkdirSync(join(folder, "inside"), { recursive: true });
  const source = join(folder, "inside", "recipe.txt");
  writeFileSync(source, "lemon");
  writeFileSync(join(folder, "lights.txt"), "soft");
  const picker = async () => {
    await title("Attach files");
    await btn("From repository");
    await p.locator(".repoPicker").waitFor();
  };
  await picker();
  await p.locator(".repoPicker input[type=file]").setInputFiles(folder);
  await p.getByText("Imports (2)").waitFor();
  await title("Close picker");
  await label("Message").fill("Read @palette");
  await p.locator(".refMenu [role=option]").first().click();
  await p.locator(".composer .draftFile").getByText("recipe.txt").waitFor();
  assert.equal(await p.locator(".composer .draftFile").count(), 2);
  await picker();
  await btn("Imports (2)");
  await btn("Remove all");
  await p
    .locator("dialog.surfaceDialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await btn("Remove all");
  await btn("Continue");
  await p.getByText("Imports (2)").waitFor({ state: "detached" });
  await title("Close picker");
  assert.equal(readFileSync(source, "utf8"), "lemon");
  await title("Send");
  await p
    .getByText("Kitchen geometry inspected.", { exact: false })
    .first()
    .waitFor();
  const payload = readFileSync(join(tmp, "input-1"), "utf8");
  assert(payload.includes("palette/inside/recipe.txt"));
  assert(payload.includes("palette/lights.txt"));
  await title("Stop");
  await p.getByText("interrupted", { exact: true }).first().waitFor();
  await p.reload();
  await picker();
  assert.equal(await p.getByText("Imports (2)").count(), 0);
  assert.equal(await p.locator(".feed .draftFile").count(), 2);
  console.log(
    "Imported folder references, removal and retained chat attachments passed",
  );
});
