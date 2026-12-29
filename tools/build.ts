import { mkdir, copyFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
if (!(await Bun.file("src-tauri/icons/icon.ico").exists())) {
  const icon = Bun.spawnSync([
    "bunx",
    "tauri",
    "icon",
    "src/shed.svg",
    "-o",
    "src-tauri/icons",
  ]);
  if (!icon.success) throw Error(icon.stderr.toString());
}
const output = await Bun.build({
  entrypoints: ["src/main.tsx"],
  outdir: "dist",
  target: "browser",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
if (!output.success) throw new AggregateError(output.logs);
for (const name of ["geist", "geist-mono"]) {
  await copyFile(
    "node_modules/@fontsource-variable/" +
      name +
      "/files/" +
      name +
      "-latin-wght-normal.woff2",
    "dist/" + name + ".woff2",
  );
  await copyFile(
    "node_modules/@fontsource-variable/" + name + "/LICENSE",
    "dist/" + name + ".license.txt",
  );
}
await copyFile("src/shed.svg", "dist/shed.svg");
const css = await Promise.all(
  [
    "node_modules/@xterm/xterm/css/xterm.css",
    "src/style.css",
    "src/system.css",
    "src/git.css",
    "src/compare.css",
    "src/desktop.css",
    "src/surface.css",
    "src/response.css",
    "src/preferences.css",
    "src/assets.css",
    "src/navigation.css",
    "src/servers.css",
    "src/review-copy.css",
    "src/runner.css",
    "src/chat-extra.css",
    "src/photo-notes.css",
    "src/editor.css",
    "src/board.css",
    "src/workspaces.css",
    "src/usage.css",
  ].map((path) => Bun.file(path).text()),
);
await Bun.write("dist/style.css", css.join("\n"));
await Bun.write(
  "dist/index.html",
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Shed</title><link rel="stylesheet" href="/style.css"></head><body><div id="root"><div class="boot"><img src="/shed.svg" width="54" alt=""><strong>Shed</strong><span>Starting workspace</span><div></div></div></div><script type="module" src="/main.js"></script></body></html>',
);
