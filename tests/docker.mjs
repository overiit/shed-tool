import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { checkProxy } from "./https-proxy.mjs";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const configOnly = process.argv.includes("--config-only");
if (!configOnly && process.platform !== "linux")
  throw Error("Run the container test on Linux or use --config-only.");
const name = "shed-test-" + randomUUID();
const dir = mkdtempSync(join(tmpdir(), name));
const file = join(dir, "owner");
const key = randomUUID();
const data = Buffer.from(randomUUID());
const hash = createHash("sha256").update(data).digest("hex");
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^(SHED|COMPOSE)_/.test(k)),
);
let hosted = false;
let generate = false;
function diagnostics(text) {
  return text
    .replaceAll(key, "[private]")
    .replace(/[A-Za-z0-9_-]{24,}/g, "[private]")
    .slice(-1600);
}
function compose(...args) {
  const result = spawnSync(
    "docker",
    [
      "compose",
      "--project-name",
      name,
      ...(hosted ? ["--file", "compose.yaml"] : []),
      ...args,
    ],
    {
      maxBuffer: 16 * 1024 * 1024,
      timeout: args[0] === "build" ? 300000 : 150000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      env: {
        ...env,
        COMPOSE_DISABLE_ENV_FILE: "1",
        ...(hosted
          ? generate
            ? {}
            : { SHED_OWNER_KEY: key }
          : { SHED_OWNER_FILE: file }),
        SHED_VERSION: process.env.SHED_VERSION || "0.2.123",
        SHED_HTTP_PORT: "0",
      },
    },
  );
  if (result.status !== 0) {
    let detail = diagnostics(result.stderr || "");
    if (args[0] === "up") {
      try {
        detail += "\n" + diagnostics(compose("logs", "--tail", "12", "sync"));
      } catch {
        detail += "\nService logs unavailable.";
      }
    }
    throw Error(
      "docker compose " +
        args[0] +
        " failed (" +
        (result.error?.code || result.status) +
        ")\n" +
        detail,
    );
  }
  return (result.stdout + (args[0] === "logs" ? result.stderr : "")).trim();
}

async function check(previous) {
  compose("up", "-d", "--wait", "--wait-timeout", "120");
  const container = compose("ps", "-q", "sync");
  assert(container && previous?.container !== container);
  const health = execFileSync(
    "docker",
    ["inspect", "--format", "{{.State.Health.Status}}", container],
    { encoding: "utf8" },
  );
  assert.equal(health.trim(), "healthy");
  const address = compose("port", "sync", "4320");
  assert.match(address, /^127\.0\.0\.1:[1-9]\d*$/);
  const request = (path, options = {}) =>
    fetch("http://" + address + "/v1/" + path, {
      signal: AbortSignal.timeout(10000),
      ...options,
    });
  const home = await fetch("http://" + address + "/");
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Your server is running/);
  const version = await request("version");
  assert.equal(version.status, 200);
  const { release, protocol } = await version.json();
  assert.match(release, /^\d+\.\d+\.\d+/);
  assert.equal(release, process.env.SHED_VERSION || "0.2.123");
  assert.equal(version.headers.get("X-Shed-Protocol"), String(protocol));
  assert.equal((await request("session")).status, 401);
  const headers = { authorization: "Bearer " + key };
  const session = await request("session", { headers });
  assert.equal(session.status, 200);
  const { project, storage } = await session.json();
  assert.equal(project.name, "Default");
  assert.equal(storage, "Server disk");
  const path = "projects/" + project.id + "/files/" + hash;
  if (previous) assert.equal(project.id, previous.id);
  else assert((await request(path, { headers, method: "PUT", body: data })).ok);
  const download = await request(path, { headers });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), data);
  return { container, id: project.id, address, release };
}

try {
  execFileSync("bun", ["test", "tests/docker-context.test.ts"], {
    stdio: "inherit",
  });
  hosted = true;
  const base = JSON.parse(compose("config", "--format", "json")).services.sync;
  assert(!base.secrets && !base.ports);
  assert(base.volumes.every((v) => v.type === "volume"));
  assert(base.environment.SHED_OWNER_KEY === key);
  assert(!JSON.stringify(base.build).includes(key));
  generate = true;
  assert(
    !JSON.parse(compose("config", "--format", "json")).services.sync.environment
      .SHED_OWNER_KEY,
  );
  hosted = false;
  writeFileSync(file, key + "\n");
  chmodSync(file, 0o444);
  const config = JSON.parse(compose("config", "--format", "json"));
  assert.equal(config.name, name);
  assert.equal(
    config.services.sync.build.args.SHED_VERSION,
    process.env.SHED_VERSION || "0.2.123",
  );
  assert.equal(config.volumes.data.name, name + "_data");
  assert.equal(config.services.sync.ports[0].host_ip, "127.0.0.1");
  assert.equal(config.services.sync.read_only, true);
  assert(!JSON.stringify(config).includes(key));
  if (!configOnly) {
    const vault = name + "-backups";
    let created = false;
    const failures = [];
    try {
      compose("build", "sync");
      chmodSync(file, 0o600);
      writeFileSync(file, "");
      chmodSync(file, 0o444);
      assert.throws(() =>
        compose("up", "-d", "--wait", "--wait-timeout", "15"),
      );
      assert(compose("logs", "sync").includes("Empty owner secret"));
      compose("down", "--volumes");
      chmodSync(file, 0o600);
      writeFileSync(file, key + "\n");
      chmodSync(file, 0o444);
      hosted = true;
      compose("up", "-d", "--wait", "--wait-timeout", "120");
      const probe = () =>
        compose(
          "exec",
          "-T",
          "sync",
          "bun",
          "-e",
          `
        const files=await import("node:fs");
        if(!files.existsSync("/data/owner.key")||files.readdirSync("/data").some(name=>name.startsWith("owner.key.")&&name.endsWith(".tmp")))process.exit(1);
        const key=await Bun.file("/data/owner.key").text();
        if(!/^[a-f0-9]{64}$/.test(key))process.exit(1);
        const response=await fetch("http://127.0.0.1:4320/v1/session",{headers:{Authorization:"Bearer "+key}});
        const user=await response.json();
        if(!response.ok||!user.owner)process.exit(1);
        console.log(user.project.id)
      `,
        );
      const generatedProject = probe();
      assert(generatedProject);
      assert(!/[a-f0-9]{64}/.test(compose("logs", "sync")));
      compose("down");
      compose(
        "run",
        "--rm",
        "--no-deps",
        "-T",
        "--entrypoint",
        "bun",
        "sync",
        "-e",
        'import {renameSync} from "node:fs"; renameSync("/data/owner.key","/data/owner.key."+crypto.randomUUID()+".tmp")',
      );
      compose("up", "-d", "--wait", "--wait-timeout", "120");
      assert.equal(probe(), generatedProject);
      compose("down");
      generate = false;
      compose("up", "-d", "--wait", "--wait-timeout", "120");
      const projectId = compose(
        "exec",
        "-T",
        "sync",
        "bun",
        "-e",
        `const response=await fetch("http://127.0.0.1:4320/v1/session",{headers:{Authorization:"Bearer "+process.env.SHED_OWNER_KEY}});if(!response.ok)process.exit(1);console.log((await response.json()).project.id)`,
      );
      assert.equal(projectId, generatedProject);
      compose("down");
      hosted = false;
      const previous = await check();
      assert.equal(previous.id, projectId);
      compose("down");
      const restarted = await check(previous);
      compose("stop", "sync");
      execFileSync("docker", ["volume", "create", vault]);
      created = true;
      const maintenance = (mode) => [
        "run",
        "--rm",
        "--no-deps",
        "-T",
        "--entrypoint",
        "bun",
        "-v",
        vault + ":/backup" + (mode === "backup" ? "" : ":ro"),
        "sync",
        "server.js",
        mode,
        "/backup/snapshot",
      ];
      assert.match(compose(...maintenance("backup")), /Local files: 1/);
      assert.match(compose(...maintenance("verify-backup")), /Local files: 1/);
      compose("down", "--volumes");
      assert.match(
        compose(...maintenance("restore"), "--dry-run"),
        /Dry run passed/,
      );
      assert.match(compose(...maintenance("restore")), /Local files: 1/);
      const restored = await check(restarted);
      await checkProxy(restored, key, () => compose("logs", "sync"));
    } catch (error) {
      failures.push(error);
    } finally {
      try {
        compose("down", "--volumes", "--rmi", "local");
      } catch (error) {
        failures.push(error);
      }
      if (created) {
        try {
          execFileSync("docker", ["volume", "rm", vault]);
        } catch (error) {
          failures.push(error);
        }
      }
    }
    if (failures.length)
      throw new AggregateError(failures, "Compose test or cleanup failed");
  }
  console.log(
    configOnly ? "Compose configuration passed" : "Docker sync restart passed",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
