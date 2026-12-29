import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  renameSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { strict as assert } from "node:assert";
import { startSync } from "../sync/server";
import { runnerCall, type Device } from "../sync/runner-api";
import { unzipSync } from "fflate";
import { request } from "../sync/client";
import { digest } from "../sync/local-s3";

const worker = resolve(
  process.env.SHED_WORKER ||
    "src-tauri/target/debug/shed-agent" +
      (process.platform === "win32" ? ".exe" : ""),
);
assert(existsSync(worker), "Set SHED_WORKER to a local shed-agent binary.");
const root = mkdtempSync(join(tmpdir(), "shed-speed-"));
const source = join(root, "source"),
  runner = join(root, "runner"),
  origin = join(root, "origin.git");
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(SHED_|GIT_)/i.test(k)),
  ),
  HOME: root,
  GIT_CONFIG_GLOBAL: join(root, "global"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  TEMP: root,
  TMP: root,
  TMPDIR: root,
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: "pipe",
  }).trim();
const key = crypto.randomUUID();
const host = startSync({
  SHED_DATA: join(root, "server"),
  SHED_PORT: "0",
  SHED_OWNER_KEY: key,
});
const owner = { url: host.server.url.origin, key };
let bytes = 0,
  uploads = 0;
let legacy = false;
const proxy = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 60,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const data = await req.arrayBuffer();
    if (req.method === "PUT" && path.includes("/runners/parts/")) {
      bytes += data.byteLength;
      uploads++;
    }
    const response = await fetch(owner.url + path, {
      method: req.method,
      headers: {
        authorization: req.headers.get("authorization") ?? "",
        "x-shed-version": req.headers.get("x-shed-version") ?? "",
        "x-shed-protocol": req.headers.get("x-shed-protocol") ?? "",
        "content-type": req.headers.get("content-type") ?? "",
      },
      body: req.method === "GET" ? undefined : data,
    });
    if (legacy && path.endsWith("/next")) {
      const message = await response.json();
      delete message.reuse;
      return Response.json(message, {
        headers: {
          "x-shed-version": response.headers.get("x-shed-version")!,
          "x-shed-protocol": response.headers.get("x-shed-protocol")!,
          "x-shed-min-protocol": response.headers.get("x-shed-min-protocol")!,
        },
      });
    }
    const headers = new Headers(response.headers);
    headers.delete("content-encoding");
    headers.delete("content-length");
    headers.delete("transfer-encoding");
    const body = response.body ? await response.arrayBuffer() : null;
    return new Response(body, { status: response.status, headers });
  },
});
try {
  mkdirSync(source);
  git(source, "init", "-b", "main");
  git(source, "lfs", "install", "--local");
  git(source, "lfs", "track", "*.bin");
  const asset = Buffer.alloc(24 * 1024 * 1024);
  for (let i = 0; i < asset.length; i += 65536) asset.writeUInt32LE(i, i);
  writeFileSync(join(source, "textures.bin"), asset);
  writeFileSync(join(source, "scene.txt"), "scene 1\n");
  writeFileSync(join(source, ".gitignore"), "/release/\n");
  git(source, "add", ".");
  git(
    source,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "Add textures",
  );
  git(root, "init", "--bare", "-b", "main", origin);
  git(source, "remote", "add", "origin", origin);
  git(source, "push", "origin", "main");
  git(root, "clone", "--no-checkout", origin, runner);
  git(runner, "lfs", "install", "--local");
  const object = digest(asset);
  const cached = join(
    runner,
    ".git",
    "lfs",
    "objects",
    object.slice(0, 2),
    object.slice(2, 4),
    object,
  );
  assert(!existsSync(cached));
  const action =
    process.platform === "win32"
      ? "mkdir release && copy textures.bin release && copy scene.txt release"
      : "mkdir release && cp textures.bin scene.txt release/";
  const ticket = await runnerCall(owner, "pair", {});
  const launch = (skip: boolean) =>
    Bun.spawn(
      [
        process.execPath,
        "sync/runner.ts",
        "--server",
        proxy.url.origin,
        "--repo",
        runner,
        "--worker",
        worker,
        "--state-dir",
        join(root, "credentials"),
        "--once",
        ...(first
          ? [
              "--allow",
              "actions",
              "--action",
              "Export=" + action,
              "--action",
              "Edit=" +
                (process.platform === "win32"
                  ? "copy scene.txt runner-proof.txt"
                  : "cp scene.txt runner-proof.txt"),
              "--output",
              "Export=release",
              "--pair-stdin",
            ]
          : []),
      ],
      {
        env: skip ? { ...env, GIT_LFS_SKIP_SMUDGE: "1" } : env,
        stdin: first ? new Blob([ticket.code + "\n"]) : "ignore",
        stdout: "inherit",
        stderr: "inherit",
      },
    );
  let first = true;
  for (const phase of [
    "cold",
    "repeat",
    "scene edit",
    "legacy server",
    "source change",
    "missing LFS",
    "excluded LFS",
    "deleted LFS",
    "renamed LFS",
    "resized LFS",
    "sparse checkout",
  ]) {
    legacy = phase === "legacy server";
    if (phase === "repeat")
      git(runner, "remote", "set-url", "origin", join(root, "offline.git"));
    if (phase === "scene edit")
      writeFileSync(join(source, "scene.txt"), "scene 2\n");
    if (phase === "source change") git(source, "restore", "scene.txt");
    const texture = join(source, "textures.bin");
    if (phase === "excluded LFS")
      git(runner, "config", "lfs.fetchexclude", "*.bin");
    if (phase === "deleted LFS") {
      git(runner, "config", "--unset", "lfs.fetchexclude");
      rmSync(texture);
    }
    if (phase === "renamed LFS") {
      git(source, "restore", "textures.bin");
      renameSync(texture, join(source, "new.bin"));
    }
    if (phase === "resized LFS") {
      rmSync(join(source, "new.bin"));
      writeFileSync(texture, asset.subarray(0, 123));
    }
    if (phase === "sparse checkout") {
      git(source, "restore", "textures.bin");
      git(runner, "sparse-checkout", "set", "--no-cone", "scene.txt");
    }
    const snapshot = JSON.parse(
      execFileSync(worker, ["--repo", source, "--git", "runnerSnapshot"], {
        input: "{}\n",
        encoding: "utf8",
        env,
      }),
    );
    if (phase === "resized LFS") {
      const id = digest(asset.subarray(0, 123));
      const path = join(
        runner,
        ".git",
        "lfs",
        "objects",
        id.slice(0, 2),
        id.slice(2, 4),
      );
      mkdirSync(path, { recursive: true });
      copyFileSync(texture, join(path, id));
    }
    console.log("Testing", phase);
    const proc = launch(phase === "missing LFS");
    try {
      let device: Device | undefined;
      for (let i = 0; i < 100 && !device; i++) {
        await delay(100);
        if (proc.exitCode !== null)
          throw Error("Runner stopped before pairing.");
        device = (await runnerCall<Device[]>(owner, ""))[0];
      }
      assert(device);
      if (first) await runnerCall(owner, "approve", { id: device.id });
      first = false;
      const id = crypto.randomUUID();
      bytes = 0;
      uploads = 0;
      const began = performance.now();
      await runnerCall(owner, "submit", {
        ...snapshot,
        id,
        device: device.id,
        kind: "action",
        action:
          phase === "source change" || /^(renamed|deleted|resized)/.test(phase)
            ? "Edit"
            : "Export",
      });
      await Promise.race([
        proc.exited,
        delay(60000, undefined, { ref: false }).then(() => {
          throw Error("Runner timed out during " + phase);
        }),
      ]);
      const ms = Math.round(performance.now() - began);
      const status = await runnerCall(owner, "status", { id });
      if (phase === "sparse checkout") {
        assert.equal(status.state, "failed");
        assert.match(status.result.error, /complete checkout/);
        assert.equal(bytes, 0);
        continue;
      }
      if (phase === "missing LFS" || phase === "excluded LFS") {
        assert.equal(status.state, "failed");
        assert.match(status.result.error, /Git LFS content is missing/);
        assert.equal(bytes, 0);
        console.log("Blocked missing LFS content before export.");
        continue;
      }
      assert.equal(
        status.state,
        "done",
        status.result.error || status.result.buildError,
      );
      if (
        phase === "source change" ||
        /^(renamed|deleted|resized)/.test(phase)
      ) {
        assert.equal(snapshot.patch === "", phase === "source change");
        assert.match(
          Buffer.from(status.result.patch, "base64").toString(),
          /runner-proof.txt/,
        );
        console.log("Returned untracked source changes as a patch.", phase);
        continue;
      }
      const result = await request(
        owner.url + "/v1/runners/download",
        { method: "POST", body: JSON.stringify({ id }) },
        key,
      );
      const zip = unzipSync(new Uint8Array(await result.arrayBuffer()));
      assert.equal(digest(zip["textures.bin"]), object);
      assert.equal(
        Buffer.from(zip["scene.txt"]).toString().trim(),
        phase === "scene edit" || legacy ? "scene 2" : "scene 1",
      );
      assert.equal(digest(readFileSync(cached)), object);
      if (phase === "repeat") assert.equal(bytes, 0);
      if (phase === "scene edit") assert(bytes > 0 && bytes < 1024);
      if (legacy || phase === "cold") assert(bytes > asset.length);
      console.log(
        JSON.stringify({ phase, ms, uploads, bytes, lfs: asset.length }),
      );
    } finally {
      if (proc.exitCode === null) {
        proc.kill();
        const timer = setTimeout(() => proc.kill("SIGKILL"), 5000);
        await proc.exited;
        clearTimeout(timer);
      }
    }
  }
} finally {
  await proxy.stop(true);
  await host.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
}
