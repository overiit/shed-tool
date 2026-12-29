import { desktop } from "./harness.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
await desktop("project-setup", async ({ p, btn, title, label, snap, tmp }) => {
  const folder = join(tmp, "Studio");
  mkdirSync(folder);
  execFileSync("git", ["init", "-q", "-b", "main", folder]);
  writeFileSync(
    join(folder, "package.json"),
    JSON.stringify({
      scripts: {
        dev: "vite",
        build: "tsc && vite build",
        pretest: "echo ran > ran.txt",
        test: "vitest run",
        deploy: "echo publish",
      },
      packageManager: "bun@1.3.0",
    }),
  );
  await title("Switch project");
  await p.getByText("More projects").first().click();
  await label("Project folder").fill(folder);
  await btn("Open project");
  await btn("Find actions");
  await p.getByText('pretest = "echo ran > ran.txt"').waitFor();
  assert(await p.getByRole("button", { name: "Save selected" }).isDisabled());
  assert.equal(await p.locator(".setupOptions label").count(), 3);
  await label("Development run").check();
  await label("Test").check();
  assert.match(
    await label("Test").evaluate(
      (el) =>
        document.getElementById(el.getAttribute("aria-describedby"))
          .textContent,
    ),
    /pretest/,
  );
  await snap("setup-software");
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (value?.entries?.some((item) => item.privateAction)) {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Test quota", "QuotaExceededError");
      }
      return put.call(this, value, ...args);
    };
  });
  await btn("Save selected");
  await p.getByText(/Could not save actions/).waitFor();
  assert(await label("Test").isChecked());
  await btn("Save selected");
  await title("Project actions");
  await p.getByTitle("bun run test", { exact: true }).click();
  await p.getByRole("button", { name: "Run in terminal" }).waitFor();
  assert.equal(existsSync(join(folder, "ran.txt")), false);
  await title("Close");
  await btn("Settings");
  await btn("Project setup");
  await btn("Find actions");
  await p.getByText("Test (already saved)").waitFor();
  assert(await label("Test").isDisabled());
  await btn("Ask an agent");
  await btn("Continue to workspace");
  await label("Workspace prompt").waitFor();
  assert.equal(existsSync(join(folder, "ran.txt")), false);
  assert.equal(existsSync(join(tmp, "input-1")), false);
  console.log(
    "Bun project setup, review, deduplication and agent fallback passed without running scripts",
  );
});
