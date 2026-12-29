import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";

export async function withServer(origin, run) {
  const root = mkdtempSync(join(tmpdir(), "shed-browser-")),
    key = randomUUID();
  const server = spawn("bun", ["sync/server.ts"], {
    windowsHide: true,
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([k]) => !/^SHED_/i.test(k)),
      ),
      SHED_OWNER_KEY: key,
      SHED_DATA: root,
      SHED_PORT: "0",
      SHED_ORIGINS: origin,
    },
  });
  const lines = createInterface({ input: server.stdout });
  const closed = once(server, "close");
  server.stderr.resume();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const [line] = await Promise.race([
      once(lines, "line", { signal: controller.signal }),
      closed.then(([code]) => {
        throw Error("Server exited during setup (" + code + ")");
      }),
    ]);
    clearTimeout(timeout);
    const url = line.match(
      /^Shed sync at (http:\/\/127\.0\.0\.1:\d+\/?)$/,
    )?.[1];
    if (!url) throw Error("Expected loopback server address");
    return await run({ url, key });
  } finally {
    clearTimeout(timeout);
    lines.close();
    if (server.exitCode === null && server.pid) server.kill();
    await closed.catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  }
}
