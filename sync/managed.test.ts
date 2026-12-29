import { randomBytes, createHash } from "node:crypto";
import { test, expect } from "bun:test";
import {
  mkdtempSync,
  linkSync,
  chmodSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("managed startup keeps the owner key private, survives restarts and refuses damaged credentials", async () => {
  const dir = mkdtempSync(join(tmpdir(), "shed-managed-"));
  const path = join(dir, "owner.key");
  const occupied = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      return new Response("taken");
    },
  });
  const port = String(occupied.port);
  const url = "http://127.0.0.1:" + port;
  async function run(status: string, check?: (token: string) => Promise<void>) {
    const token = randomBytes(32).toString("hex");
    const proc = Bun.spawn(
      [process.execPath, join(import.meta.dir, "server.ts"), "--managed"],
      {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          SHED_HOST: "0.0.0.0",
          SHED_PORT: port,
          SHED_DATA: dir,
          SHED_OWNER_KEY: "invalid",
        },
      },
    );
    const reader = proc.stdout.getReader();
    try {
      proc.stdin.write("start " + token + "\n");
      await proc.stdin.flush();
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value).trim() === status).toBe(
        true,
      );
      await check?.(token);
    } finally {
      proc.stdin.end();
      expect(await proc.exited).toBe(status.startsWith("ready") ? 0 : 1);
      expect((await reader.read()).done).toBe(true);
      expect((await new Response(proc.stderr).text()).length).toBe(0);
    }
  }
  try {
    writeFileSync(path + ".tmp", "incomplete");
    await run("busy");
    expect(await (await fetch(url)).text()).toBe("taken");
    await occupied.stop(true);
    const key = readFileSync(path, "utf8");
    expect(key.length).toBe(64);
    let previous = "";
    const ready =
      "ready " + port + " " + createHash("sha256").update(key).digest("hex");
    async function authorized(token: string) {
      if (previous)
        expect(
          (
            await fetch(url + "/v1/session", {
              headers: { Authorization: "Bearer " + previous },
            })
          ).status,
        ).toBe(401);
      previous = token;
      const res = await fetch(url + "/v1/session", {
        headers: { Authorization: "Bearer " + token },
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { owner: boolean }).owner).toBe(true);
    }
    await run(ready, authorized);
    linkSync(path, path + ".tmp");
    await run(ready, authorized);
    writeFileSync(path, "bad");
    await run("credential");
    writeFileSync(path, "0".repeat(64));
    await run("credential");
    unlinkSync(path);
    await run("credential");
    writeFileSync(path, key, { mode: 0o600 });
    if (process.platform !== "win32") chmodSync(path, 0o644);
    await run(ready, authorized);
  } finally {
    await occupied.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
