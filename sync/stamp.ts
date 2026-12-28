import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

const sha = process.env.GITHUB_SHA;
if (!sha && !process.env.GITHUB_RUN_NUMBER) {
  console.log("Using local build version");
} else {
  const { GITHUB_ENV, GITHUB_OUTPUT } = process.env;
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  if (
    !GITHUB_ENV ||
    !GITHUB_OUTPUT ||
    sha !== git("rev-parse", "HEAD") ||
    git("rev-parse", "--is-shallow-repository") !== "false"
  )
    throw Error(
      "Release builds require complete history for the selected commit",
    );
  const baseline = readFileSync("VERSION", "utf8").trim();
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(baseline))
    throw Error("Expected major.minor.patch in VERSION");
  const [major, minor, patch] = baseline.split(".").map(Number);
  const start = git(
    "log",
    "--first-parent",
    "-1",
    "--format=%H",
    "--",
    "VERSION",
  );
  if (!start) throw Error("Commit VERSION before building");
  const distance = Number(
    git("rev-list", "--first-parent", "--count", start + "..HEAD"),
  );
  const parts = [major, minor, patch + distance];
  if (!parts.every((n) => Number.isInteger(n) && n <= 65535))
    throw Error("Release version exceeds installer limits");
  const tag = parts.join(".");
  const config = "src-tauri/tauri.conf.json";
  const data = await Bun.file(config).json();
  await Bun.write(
    config,
    JSON.stringify({ ...data, version: tag }, null, 2) + "\n",
  );
  await Bun.write(
    "sync/release.ts",
    'export const BUILD: string = "' + tag + '";\n',
  );
  appendFileSync(GITHUB_ENV, "SHED_VERSION=" + tag + "\n");
  appendFileSync(GITHUB_OUTPUT, "version=" + tag + "\n");
  console.log("Shed release", tag);
}
