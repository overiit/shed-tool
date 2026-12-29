import { test, expect } from "bun:test";
import {
  mkdtempSync,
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
  async function run(status: string, check?: () => Promise<void>) {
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
      proc.stdin.write("start\n");
      await proc.stdin.flush();
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value).trim() === status).toBe(
        true,
      );
      await check?.();
    } finally {
      proc.stdin.end();
      expect(await proc.exited).toBe(status.startsWith("ready") ? 0 : 1);
      expect((await reader.read()).done).toBe(true);
      expect((await new Response(proc.stderr).text()).length).toBe(0);
    }
  }
  try {
    await run("busy");
    expect(await (await fetch(url)).text()).toBe("taken");
    await occupied.stop(true);
    const key = readFileSync(path, "utf8");
    expect(key.length).toBe(64);
    async function authorized() {
      const res = await fetch(url + "/v1/session", {
        headers: { Authorization: "Bearer " + key },
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { owner: boolean }).owner).toBe(true);
    }
    await run("ready " + port, authorized);
    writeFileSync(path, "0".repeat(64));
    await run("failed");
    unlinkSync(path);
    await run("failed");
    writeFileSync(path, key, { mode: 0o600 });
    await run("ready " + port, authorized);
  } finally {
    await occupied.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
