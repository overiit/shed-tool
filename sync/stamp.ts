const run = process.env.GITHUB_RUN_NUMBER;
const sha = process.env.GITHUB_SHA;
if (!run && !sha) {
  console.log("Using local build version");
} else {
  if (
    !run ||
    !/^[1-9]\d{0,14}$/.test(run) ||
    !sha ||
    !/^[a-f0-9]{40,64}$/.test(sha)
  )
    throw Error("Invalid GitHub build identity");
  const tag = "0.2." + run;
  if (process.env.SHED_VERSION !== tag) throw Error("Release version mismatch");
  const config = new URL("../src-tauri/tauri.conf.json", import.meta.url);
  const data = await Bun.file(config).json();
  await Bun.write(
    config,
    JSON.stringify({ ...data, version: tag }, null, 2) + "\n",
  );
  await Bun.write(
    new URL("./release.ts", import.meta.url),
    'export const BUILD: string = "' + tag + '";\n',
  );
  console.log("Shed release", tag);
}
export {};
