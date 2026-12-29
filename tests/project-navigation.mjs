import { desktop } from "./harness.mjs";
import { join } from "node:path";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";

await desktop(
  "project-navigation",
  async ({ p, btn, title, label, snap, tmp }) => {
    const project = "The kitchen and the island of a thousand ingredients";
    const path = join(tmp, project);
    const recent = p.locator(".projectMenu");
    await title("Server projects");
    await p.locator(".projectLocations").getByText("This computer").click();
    await btn("Open or create a local project");
    await btn("Create project");
    await label("Project folder").fill(path);
    await btn("Create repository");
    await p.locator(".currentProject strong").getByText(project).waitFor();
    if (await p.getByRole("button", { name: "Skip setup" }).count())
      await btn("Skip setup");
    assert(existsSync(join(path, ".git", "HEAD")));
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 780,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await title("Show sidebar");
    await p.keyboard.press("Control+Shift+o");
    await recent.getByText(project).waitFor();
    await p.locator(".toast").waitFor({ state: "hidden" });
    await snap("switch-compact");
    assert(await recent.evaluate((el) => el.clientWidth >= el.scrollWidth));
    await label("Find recent projects").fill("no-such-project");
    await recent.getByText("No recent projects match.").waitFor();
    await label("Find recent projects").fill("demo");
    await p.keyboard.press("Enter");
    await p
      .locator(".currentProject strong")
      .getByText("Demo kitchen")
      .waitFor({ state: "attached" });
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await p.getByTitle("Command menu (F1)").waitFor();
    await p.keyboard.press("F1");
    await p.getByPlaceholder("Find a command").fill("Switch project");
    await p.keyboard.press("Enter");
    await recent.getByText(project).waitFor();
    await p.keyboard.press("Escape");
    console.log(
      "Created and switched local projects with keyboard and compact sidebar",
    );
  },
);
