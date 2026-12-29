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
  let instance, url;
  async function stop() {
    if (!instance) return;
    const { server, closed } = instance;
    if (server.exitCode === null && !server.signalCode && server.pid)
      server.kill("SIGKILL");
    await closed.catch(() => {});
    instance = undefined;
  }
  async function start() {
    if (instance) throw Error("Server already running");
    const server = spawn("bun", ["--no-env-file", "sync/server.ts"], {
      windowsHide: true,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([k]) => !/^SHED_/i.test(k)),
        ),
        SHED_OWNER_KEY: key,
        SHED_DATA: root,
        SHED_PORT: url ? new URL(url).port : "0",
        SHED_ORIGINS: origin,
      },
    });
    const lines = createInterface({ input: server.stdout });
    const closed = once(server, "close");
    instance = { server, closed };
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
      const address = line.match(
        /^Shed sync at (http:\/\/127\.0\.0\.1:\d+\/?)$/,
      )?.[1];
      if (!address || (url && url !== address))
        throw Error("Expected loopback server address");
      url = address;
    } finally {
      clearTimeout(timeout);
      lines.close();
    }
  }
  try {
    await start();
    return await run({ url, key }, { start, stop });
  } finally {
    await stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  }
}
