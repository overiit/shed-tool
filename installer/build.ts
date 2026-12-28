import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";

const root = resolve(import.meta.dir, "..");
const out = join(root, "out");
export const installer = join(out, "Shed-Setup-x64.exe");
export const binaries = [
  "shed",
  "shed-agent",
  "shed-sync",
  "shed-runner",
  "shed-desktop",
].map((name) => name + ".exe");
const compilerURL =
  "https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip";
const digest =
  "ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8";
const compiler = join(out, "nsis-3.13.zip");
const run = (exe: string, args: string[]) =>
  execFileSync(exe, args, { cwd: root, stdio: "inherit", windowsHide: true });

export function options() {
  const {
    values: { version, publisher },
  } = parseArgs({
    options: {
      version: { type: "string" },
      publisher: { type: "string", default: "Yard (useyard.app)" },
    },
  });
  if (
    !version ||
    !/^(\d+\.){2}\d+$/.test(version) ||
    version
      .split(".")
      .some((part) => Number(part) > 65535 || String(Number(part)) !== part)
  )
    throw Error(
      "Set --version MAJOR.MINOR.PATCH with each number between 0 and 65535.",
    );
  if (!publisher || !/^[a-zA-Z0-9][a-zA-Z0-9 &.,()-]{0,80}$/.test(publisher))
    throw Error("Invalid publisher");
  return { version, publisher };
}

type Settings = ReturnType<typeof options>;
type Fixture = { id: string; folder: string; source: string; output: string };
export async function build(
  { version, publisher }: Settings,
  fixture?: Fixture,
) {
  if (process.platform !== "win32") throw Error("Build on Windows.");
  const source = fixture?.source || join(out, "package");
  const output = fixture?.output || installer;
  const icon = join(root, "src-tauri", "icons", "icon.ico");
  for (const path of [...binaries.map((name) => join(source, name)), icon]) {
    if (!existsSync(path))
      throw Error("Run bun run package:build first. Missing " + path);
  }
  mkdirSync(dirname(output), { recursive: true });
  run("cargo", [
    "build",
    "--locked",
    "--release",
    "--manifest-path",
    "installer/Cargo.toml",
    "--target-dir",
    fixture ? "installer/target/smoke" : "installer/target",
    ...(fixture ? ["--features", "smoke"] : []),
  ]);
  let bytes: Uint8Array;
  if (existsSync(compiler)) bytes = await Bun.file(compiler).bytes();
  else {
    const response = await fetch(compilerURL, {
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok)
      throw Error("NSIS download failed (" + response.status + ")");
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw Error("NSIS checksum mismatch. Check " + compiler);
  const temp = mkdtempSync(join(tmpdir(), "shed-build-"));
  try {
    const archive = join(temp, "nsis.zip");
    writeFileSync(archive, bytes);
    if (!existsSync(compiler)) writeFileSync(compiler, bytes);
    run(join(process.env.SystemRoot!, "System32", "tar.exe"), [
      "-xf",
      archive,
      "-C",
      temp,
    ]);
    const defines: Record<string, string> = {
      VERSION: version,
      FILEVERSION: version + ".0",
      PUBLISHER: publisher,
      PACKAGE: source,
      OUTPUT: output,
      ICON: icon,
      HELPER: join(
        root,
        "installer",
        "target",
        ...(fixture ? ["smoke"] : []),
        "release",
        "shed-maintenance.exe",
      ),
    };
    if (fixture) {
      defines.SMOKE = fixture.id;
      defines.TESTDIR = fixture.folder;
    } else {
      const bootstrap = join(temp, "MicrosoftEdgeWebview2Setup.exe");
      const response = await fetch(
        "https://go.microsoft.com/fwlink/p/?LinkId=2124703",
        { signal: AbortSignal.timeout(60000) },
      );
      if (!response.ok) throw Error("Unable to download WebView2 bootstrapper");
      await Bun.write(bootstrap, response);
      run(
        join(
          process.env.SystemRoot!,
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        ),
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$env:PSModulePath=$PSHOME+'\\Modules'; $s=Get-AuthenticodeSignature -LiteralPath '" +
            bootstrap.replaceAll("'", "''") +
            "' ; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notlike 'CN=Microsoft Corporation, O=Microsoft Corporation,*') {throw 'WebView2 signature verification failed'}",
        ],
      );
      defines.WEBVIEW = bootstrap;
    }
    run(join(temp, "nsis-3.13", "makensis.exe"), [
      "/V2",
      "/WX",
      "/NOCD",
      ...Object.entries(defines).map(
        ([name, value]) => "/D" + name + "=" + value,
      ),
      join(root, "installer", "shed.nsi"),
    ]);
    console.log("Built", output);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}
if (import.meta.main) await build(options());
