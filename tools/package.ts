import { mkdir, copyFile, chmod } from "node:fs/promises";
const ext = process.platform === "win32" ? ".exe" : "";
const dir = "out/package";
await mkdir(dir, { recursive: true });
function run(command: string[]) {
  const proc = Bun.spawnSync(command, { stdout: "inherit", stderr: "inherit" });
  if (!proc.success) throw Error(command[0] + " failed with " + proc.exitCode);
}
run(["bun", "run", "desktop:build"]);
for (const [binary, target] of [
  ["shed", "shed-desktop"],
  ["shed-agent", "shed-agent"],
]) {
  const path = dir + "/" + target + ext;
  await copyFile("src-tauri/target/release/" + binary + ext, path);
  if (!ext) await chmod(path, 0o755);
}
for (const [source, name] of [
  ["tools/cli.ts", "shed"],
  ["sync/server.ts", "shed-sync"],
  ["sync/runner.ts", "shed-runner"],
])
  run([
    "bun",
    "build",
    "--compile",
    source,
    "--outfile",
    dir + "/" + name + ext,
  ]);
