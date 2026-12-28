import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  existsSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { build, options, binaries, installer } from "./build";

const settings = options();
const id = "ShedTest-" + crypto.randomUUID();
const folder = mkdtempSync(join(tmpdir(), "shed setup "));
const base = "HKCU\\Software\\" + id;
const entry = base + "\\Uninstall";
const environment = base + "\\Environment";
const source = join(folder, "source");
const dir = join(folder, "bin");
const marker = join(dir, "fixture-state");
const previous = join(folder, "previous.exe");
const update = join(folder, "upgrade.exe");
const shell = join(
  process.env.SystemRoot!,
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
const reg = (...args: string[]) =>
  execFileSync(join(process.env.SystemRoot!, "System32", "reg.exe"), args, {
    windowsHide: true,
    stdio: "pipe",
    encoding: "utf8",
  }).trim();
const query = (key: string, name: string) =>
  reg("query", key, "/v", name, "/reg:64")
    .split(/REG_\w+\s+/)
    .pop()!;
const run = (exe: string, args: string[], expected = 0) => {
  const result = execFileSync(
    shell,
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "(Start-Process -FilePath $env:SHED_TEST_SETUP -ArgumentList $env:SHED_TEST_FLAGS -WindowStyle Hidden -Wait -PassThru).ExitCode",
    ],
    {
      env: {
        ...process.env,
        SHED_TEST_SETUP: exe,
        SHED_TEST_FLAGS: args.join(" "),
      },
      windowsHide: true,
      timeout: 60000,
      cwd: folder,
      encoding: "utf8",
    },
  );
  assert.equal(Number(result.trim()), expected);
};
const wait = async (test: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (test()) return;
    await Bun.sleep(100);
  }
  throw Error("Timed out waiting for fixture");
};
const path = Array.from(
  { length: 80 },
  (_, i) => "%USERPROFILE%\\folder-" + i,
).join(";");
const metadata = (file: string) =>
  JSON.parse(
    execFileSync(
      shell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-Item -LiteralPath $env:SHED_TEST_SETUP).VersionInfo | Select-Object CompanyName,ProductVersion,OriginalFilename,FileDescription | ConvertTo-Json -Compress",
      ],
      {
        env: { ...process.env, SHED_TEST_SETUP: file },
        windowsHide: true,
        encoding: "utf8",
      },
    ),
  );
try {
  mkdirSync(source);
  const desktop = join(source, "shed-desktop.exe");
  execFileSync(
    "rustc",
    ["--edition", "2021", join(import.meta.dir, "fixture.rs"), "-o", desktop],
    { windowsHide: true, cwd: folder },
  );
  for (const name of binaries)
    if (name !== "shed-desktop.exe")
      writeFileSync(join(source, name), name + " v1");
  const fixture = { id, folder, source, output: previous };
  await build({ ...settings, version: "0.0.0" }, fixture);
  for (const name of binaries)
    if (name !== "shed-desktop.exe")
      writeFileSync(join(source, name), name + " v2");
  const latest = settings.version === "0.0.0" ? "0.0.1" : settings.version;
  await build({ ...settings, version: latest }, { ...fixture, output: update });
  assert.equal(metadata(update).ProductVersion, latest);
  reg(
    "add",
    environment,
    "/v",
    "Path",
    "/t",
    "REG_EXPAND_SZ",
    "/d",
    path,
    "/f",
    "/reg:64",
  );
  run(previous, ["/S"]);
  assert(existsSync(join(folder, "Shed.lnk")));
  assert(!existsSync(marker));
  assert.equal(query(entry, "DisplayVersion"), "0.0.0");
  assert.equal(query(entry, "Publisher"), settings.publisher);
  assert.equal(query(entry, "InstallLocation"), dir);
  assert.equal(
    query(entry, "QuietUninstallString"),
    '"' + join(dir, "Uninstall.exe") + '" /S',
  );
  assert.equal(query(environment, "Path"), dir + ";" + path);
  for (const name of binaries) assert(existsSync(join(dir, name)));
  const original = [...binaries, "Uninstall.exe"].map((name) => ({
    name,
    bytes: readFileSync(join(dir, name)),
  }));
  process.env.SHED_TEST_SWAP_FAILURE = "1";
  try {
    run(update, ["/S", "/NOPATH"], 112);
  } finally {
    delete process.env.SHED_TEST_SWAP_FAILURE;
  }
  for (const { name, bytes } of original)
    assert.deepEqual(readFileSync(join(dir, name)), bytes);
  assert.equal(query(entry, "DisplayVersion"), "0.0.0");
  assert.equal(query(environment, "Path"), dir + ";" + path);
  const sync = join(dir, "shed-sync.exe");
  copyFileSync(resolve("out/package/shed-sync.exe"), sync);
  const service = spawn(sync, [], {
    cwd: folder,
    windowsHide: true,
    stdio: "pipe",
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([k]) => !k.startsWith("SHED_")),
      ),
      SHED_DATA: join(folder, "sync-data"),
      SHED_OWNER_KEY: crypto.randomUUID(),
      SHED_PORT: "0",
    },
  });
  try {
    await Promise.race([
      once(service.stdout, "data"),
      Bun.sleep(10000).then(() => {
        throw Error("Server failed to start");
      }),
    ]);
    run(update, ["/S", "/UPDATE"], 32);
    await wait(
      () => existsSync(marker) && readFileSync(marker, "utf8") === "started",
    );
    rmSync(marker);
    assert.equal(service.exitCode, null);
    assert.equal(query(entry, "DisplayVersion"), "0.0.0");
    assert.equal(
      readFileSync(join(dir, "shed-agent.exe"), "utf8"),
      "shed-agent.exe v1",
    );
  } finally {
    if (service.exitCode === null) {
      const ended = once(service, "exit");
      service.kill();
      await ended;
    }
  }
  copyFileSync(desktop, join(dir, "shed-agent.exe"));
  const agent = spawn(join(dir, "shed-agent.exe"), ["hold"], {
    windowsHide: true,
    cwd: folder,
  });
  const holding = spawn(join(dir, "shed-desktop.exe"), ["hold"], {
    windowsHide: true,
    cwd: folder,
  });
  await wait(() => existsSync(marker) && existsSync(join(dir, "agent-state")));
  run(update, ["/UPDATE"]);
  await wait(() => readFileSync(marker, "utf8") === "started");
  await wait(() => holding.exitCode !== null && agent.exitCode !== null);
  for (const name of binaries)
    assert.deepEqual(
      readFileSync(join(dir, name)),
      readFileSync(join(source, name)),
    );
  assert.equal(query(entry, "DisplayVersion"), latest);
  assert.equal(query(environment, "Path"), dir + ";" + path);
  run(previous, ["/S"], 1638);
  assert.equal(query(entry, "DisplayVersion"), latest);
  const remove = () => {
    const exe = join(folder, "remove.exe");
    copyFileSync(join(dir, "Uninstall.exe"), exe);
    run(exe, ["/S", "_?=" + dir]);
    assert(!existsSync(join(folder, "Shed.lnk")));
    assert.throws(() => reg("query", entry));
    for (const name of binaries) assert(!existsSync(join(dir, name)));
  };
  remove();
  assert.equal(query(environment, "Path"), path);
  assert(existsSync(marker));
  run(update, ["/S", "/NOPATH"]);
  assert.equal(query(environment, "Path"), path);
  remove();
  assert.deepEqual(metadata(installer), {
    CompanyName: settings.publisher,
    ProductVersion: settings.version,
    OriginalFilename: "Shed-Setup-x64.exe",
    FileDescription: "Shed Setup",
  });
  console.log(
    "Installer metadata, per-user files, PATH, rollback, service protection, desktop restart, downgrade guard and uninstall passed",
  );
} finally {
  try {
    reg("delete", base, "/f", "/reg:64");
  } catch {}
  rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
}
