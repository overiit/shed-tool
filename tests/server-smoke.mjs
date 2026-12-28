import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
import { createInterface } from "node:readline";

const bucket = process.argv.includes("--bucket");
const exe = resolve(
  process.argv.slice(2).find((a) => a !== "--bucket") ||
    "out/shed-sync" + (process.platform === "win32" ? ".exe" : ""),
);
const data = mkdtempSync(join(tmpdir(), "shed-sync-test-"));
const key = randomUUID(),
  content = Buffer.from(randomUUID());
const hash = createHash("sha256").update(content).digest("hex");
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("SHED_")),
);
if (bucket) {
  for (const name of [
    "SHED_BUCKET",
    "SHED_ENDPOINT",
    "SHED_REGION",
    "SHED_ACCESS_KEY_ID",
    "SHED_SECRET_ACCESS_KEY",
  ]) {
    const value = process.env[name];
    if (value) env[name] = value;
    else if (name !== "SHED_REGION") throw Error("Missing " + name);
  }
}
async function run(restart) {
  const server = spawn(exe, [], {
    cwd: data,
    env: { ...env, SHED_OWNER_KEY: key, SHED_PORT: "0", SHED_DATA: data },
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
  });
  const exit = once(server, "exit");
  const lines = createInterface({ input: server.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, "line", { signal: AbortSignal.timeout(20000) }),
      exit.then(() => {
        throw Error("Server failed to start");
      }),
    ]);
    const url = new URL(line.split(" at ")[1]);
    assert.equal(url.hostname, "127.0.0.1");
    const request = async (path, method = "GET", body) => {
      const response = await fetch(new URL("v1/" + path, url), {
        method,
        body,
        headers: { authorization: "Bearer " + key },
        signal: AbortSignal.timeout(10000),
      });
      assert(response.ok, path + " " + response.status);
      return response;
    };
    const { project, storage } = await (await request("session")).json();
    assert.equal(storage, bucket ? "S3 compatible" : "Server disk");
    const scope = "projects/" + project.id + "/";
    if (!restart) {
      if (bucket)
        console.log("Test object:", "shed/" + project.id + "/" + hash);
      await request(scope + "files/" + hash, "PUT", content);
      await request(
        scope + "events",
        "POST",
        JSON.stringify({
          id: randomUUID(),
          nickname: "Tester",
          deviceId: "test",
          branch: "main",
          thread: "notes",
          kind: "message",
          payload: {
            id: randomUUID(),
            title: "Smoke",
            role: "user",
            events: [],
            text: "test",
            files: [{ hash, name: "note.txt" }],
          },
        }),
      );
    } else {
      const { events } = await (await request(scope + "events")).json();
      assert.equal(events.length, 1);
      assert.equal(events[0].payload.files[0].hash, hash);
      assert.deepEqual(
        Buffer.from(
          await (await request(scope + "files/" + hash)).arrayBuffer(),
        ),
        content,
      );
    }
  } finally {
    lines.close();
    if (server.exitCode === null) {
      server.kill();
      await exit;
    }
  }
}
try {
  await run(false);
  await run(true);
  console.log(
    process.platform,
    process.arch,
    "sync restart, event and file passed",
  );
} finally {
  rmSync(data, { recursive: true, force: true, maxRetries: 10 });
}
