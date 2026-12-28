import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = readFileSync(".github/workflows/release.yml", "utf8").split(
  "          set -euo pipefail",
)[1];
assert(script);
const bash =
  process.platform === "win32"
    ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe")
    : "bash";
const dir = mkdtempSync(join(tmpdir(), "shed-release-"));
const files = [
  "Shed-windows-x64.exe",
  "shed-windows-x64.zip",
  ...["linux", "macos"].flatMap((os) =>
    ["arm64", "x64"].map((arch) => "shed-" + os + "-" + arch + ".tar.gz"),
  ),
  "shed-sync-windows-x64.exe",
  ...["linux", "macos"].flatMap((os) =>
    ["arm64", "x64"].map((arch) => "shed-sync-" + os + "-" + arch + ".tar.gz"),
  ),
];
function publish(state, head = "123456789abc0000") {
  execFileSync(
    bash,
    [
      "-c",
      `
set -euo pipefail
function gh {
 echo "$*" >> calls
 case "$1 $2" in
 "release view") [[ "$STATE" != "absent" ]] ;;
 "api "*) echo "$HEAD" ;;
 esac
}
function jq { [[ "$STATE" == "public" ]]; }
` + script,
    ],
    {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GH_TOKEN: "",
        GH_REPO: "test/shed",
        GITHUB_SHA: "123456789abc0000",
        GITHUB_RUN_NUMBER: "52",
        STATE: state,
        HEAD: head,
      },
    },
  );
  return readFileSync(join(dir, "calls"), "utf8");
}
try {
  assert.throws(() => publish("absent"));
  for (const f of files) writeFileSync(join(dir, f), f);
  for (const state of ["absent", "draft", "public"]) {
    writeFileSync(join(dir, "calls"), "");
    const calls = publish(state, state === "draft" ? "different" : undefined);
    if (state === "public") assert.match(calls.trim(), /^release view [^\n]+$/);
    assert.equal(
      calls.includes("release create build-52-123456789abc"),
      state === "absent",
    );
    assert.equal(calls.includes("release upload"), state !== "public");
    assert.equal(calls.includes("--draft=false"), state !== "public");
    if (state !== "public") {
      assert(calls.includes("--latest=" + (state === "absent")));
      assert(calls.includes("SHA256SUMS --clobber"));
      for (const file of files) assert(calls.includes(file));
    }
  }
  execFileSync(bash, ["-c", "sha256sum --check SHA256SUMS"], { cwd: dir });
  console.log(
    "Release packaging, retry, stale head and publish dry run passed",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
