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
  const tag = "build-" + run + "-" + sha.slice(0, 12);
  await Bun.write(
    new URL("./release.ts", import.meta.url),
    'export const BUILD = "' + tag + '";\n',
  );
  console.log("Shed release", tag);
}
export {};
