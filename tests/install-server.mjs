import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  existsSync,
  readFileSync,
  mkdirSync,
  rmSync,
  statSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { installServer, resumeServer, repository } from "../src/hosting.ts";

assert.equal(process.platform, "linux");
const temp = mkdtempSync(join(tmpdir(), "shed-install-"));
const name = "shed-install-" + randomUUID();
const repo = join(temp, "source");
const folder = join(temp, name);
const neighbor = join(temp, "other");
const version = "0.2.123";
const env = {
  HOME: temp,
  PATH: process.env.PATH,
  GIT_ALLOW_PROTOCOL: "file",
  GIT_CONFIG_NOSYSTEM: "1",
};
function run(command, args, cwd = temp) {
  return execFileSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function shell(text, cwd = temp, ok = true) {
  const script = text.replace(repository, repo).replaceAll("shed-tool", name);
  const result = spawnSync("sh", ["-c", script], {
    cwd,
    env: { ...env, SHED_HTTP_PORT: "invalid", SHED_VERSION: "invalid" },
    encoding: "utf8",
    timeout: 300000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (ok && result.status !== 0) console.error(result.stderr.slice(-1400));
  assert.equal(result.status, ok ? 0 : 1);
  return result.stdout;
}
const command = installServer(version).compose;
const volume = name + "_data";
const compose = (...args) => run("docker", ["compose", ...args], folder);
try {
  run("git", ["clone", "--no-local", "--no-tags", process.cwd(), repo]);
  run("git", ["tag", "v" + version], repo);
  mkdirSync(neighbor);
  assert.match(shell(command), /0\.2\.123/);
  const keyFile = join(folder, ".shed-sync/docker/owner");
  const key = readFileSync(keyFile, "utf8").trim();
  assert(/^[a-f0-9]{64}$/.test(key));
  assert.equal(statSync(join(folder, ".shed-sync/docker")).mode & 0o777, 0o700);
  assert.equal(statSync(join(folder, ".env")).mode & 0o077, 0);
  const check = () =>
    fetch("http://127.0.0.1:4320/v1/projects", {
      headers: { authorization: "Bearer " + key },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
  assert.equal((await check()).status, 200);
  assert.match(shell(command, temp, false), /Existing installation/);
  assert.match(shell(command, neighbor, false), /Existing installation/);
  compose("down");
  assert.equal(
    run("docker", ["volume", "ls", "-q", "--filter", "name=^" + volume + "$"]),
    volume,
  );
  assert.match(shell(command, neighbor, false), /Existing installation/);
  assert(!existsSync(join(neighbor, name)));
  const config = join(folder, ".env");
  renameSync(config, config + ".saved");
  try {
    assert.match(shell(resumeServer, temp, false), /Missing .env/);
  } finally {
    renameSync(config + ".saved", config);
  }
  assert.match(shell(resumeServer), /0\.2\.123/);
  assert.equal((await check()).status, 200);
  assert(readFileSync(keyFile, "utf8").trim() === key);
  console.log(
    "Pinned install, duplicate refusal, detached volume and owner recovery passed",
  );
} finally {
  try {
    if (existsSync(join(folder, ".env")))
      compose("down", "--volumes", "--rmi", "local");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
