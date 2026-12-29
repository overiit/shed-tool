import { desktop } from "./harness.mjs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import assert from "node:assert/strict";

if (!process.env.SHED_BLENDER)
  throw Error("Set SHED_BLENDER to a local Blender executable");

await desktop(
  "blender",
  async ({ p, title, btn, label, git, repo, tmp, snap }) => {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 940,
      deviceScaleFactor: 1,
      mobile: false,
    });
    execFileSync(
      process.env.SHED_BLENDER,
      [
        "--background",
        "--factory-startup",
        "--disable-autoexec",
        "--python-exit-code",
        "1",
        "--python-expr",
        [
          "import bpy, os",
          "image=bpy.data.images.new('Menu', 4, 4)",
          "image.filepath='//dish.png'",
          "image.use_fake_user=True",
          "obj=bpy.data.objects['Cube']",
          "obj.name='Counter'",
          "bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('old.blend'),compress=False)",
          "obj.name='Service counter'",
          "bpy.ops.mesh.primitive_cube_add(size=1,location=(1,1,1))",
          "bpy.context.object.name='Menu stand'",
          "bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('new.blend'),compress=True)",
        ].join("\n"),
      ],
      { cwd: tmp, windowsHide: true },
    );
    const path = join(repo, "kitchen.blend");
    copyFileSync(join(tmp, "old.blend"), path);
    git("add", "kitchen.blend");
    git("commit", "-m", "Add service counter");
    copyFileSync(join(tmp, "new.blend"), path);
    await title("Refresh");
    await btn("Assets");
    await p.getByTitle("Collapse to side panel").waitFor();
    await p
      .getByPlaceholder("Search files, tag:", { exact: false })
      .fill("kitchen.blend");
    const panel = p.locator(".inspectAsset");
    await panel.locator(".blendInfo").waitFor();
    await snap("blender-asset");
    await panel.locator(".blendHeader img").waitFor();
    await p.locator(".shelfTile img").first().waitFor();
    await panel.getByText("Uses (1)").waitFor();
    await panel
      .getByRole("button", { name: "Menu stand", exact: true })
      .click();
    await label("Feedback").fill("Move the stand to the left of the counter.");
    await panel.locator(".feedback button.primary").click();
    await p
      .locator(".composer .draftFile")
      .filter({ hasText: "Menu stand" })
      .waitFor();
    await btn("Compare versions");
    const comparison = p.locator(".fileCompare");
    await comparison.getByText("Counter", { exact: true }).waitFor();
    await comparison.getByText("Menu stand", { exact: true }).waitFor();
    assert.equal(await comparison.locator(".blendHeader img").count(), 2);
    await snap("blender-compare");
    await p.keyboard.press("Escape");
    await comparison.waitFor({ state: "detached" });
    await title("Close assets");
    await p
      .locator(".composer .draftFile")
      .filter({ hasText: "Menu stand" })
      .click();
    await p.locator("dialog .blendHeader img").waitFor();
    await p
      .locator("dialog .savedNote")
      .filter({ hasText: "Move the stand" })
      .waitFor();
    await snap("blender-feedback");
    console.log(
      "Raw and compressed Blender previews, dependencies, object feedback and Git comparison passed",
    );
  },
);
