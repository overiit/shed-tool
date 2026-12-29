import {
  BUILD_CHUNK,
  hash,
  endpoint,
  request,
  HttpError,
  type Config,
} from "./client";
import { runnerCall, outputPath, type RunnerBuild } from "./runner-api";

export function checkBuild(build: RunnerBuild) {
  if (
    typeof build.name !== "string" ||
    build.name.length > 150 ||
    !/^[-a-zA-Z0-9_ .()+]+\.zip$/i.test(build.name) ||
    !Number.isSafeInteger(build.bytes) ||
    build.bytes < 4 ||
    build.bytes > BUILD_CHUNK * 1024
  )
    throw Error("Invalid build name or size.");
  outputPath(build.name);
}
type Manifest = { name: string; bytes: number; parts: string[] };
export async function receiveBuild(
  stream: ReadableStream<Uint8Array>,
  manifest: Manifest,
  signal: AbortSignal,
  write: (data: Uint8Array<ArrayBuffer>) => Promise<void>,
  progress: (percent: number) => void,
) {
  const reader = stream.getReader();
  let sent = 0,
    used = 0,
    n = 0;
  const allocate = () =>
    new Uint8Array(Math.min(BUILD_CHUNK, manifest.bytes - sent));
  let block = allocate();
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > manifest.bytes - sent - used)
        throw Error("Unexpected data after build.");
      let at = 0;
      while (at < value.length) {
        const len = Math.min(block.length - used, value.length - at);
        block.set(value.subarray(at, at + len), used);
        at += len;
        used += len;
        if (used !== block.length) continue;
        if (
          (n === 0 &&
            (block[0] !== 80 ||
              block[1] !== 75 ||
              block[2] !== 3 ||
              block[3] !== 4)) ||
          (await hash(block.buffer)) !== manifest.parts[n++]
        )
          throw Error("Build verification failed. Retry the download.");
        signal.throwIfAborted();
        await write(block);
        sent += used;
        used = 0;
        progress(Math.floor((sent * 100) / manifest.bytes));
        block = allocate();
      }
    }
    signal.throwIfAborted();
    if (sent !== manifest.bytes || n !== manifest.parts.length)
      throw Error("Incomplete download. Please retry.");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function downloadBuild(
  config: Pick<Config, "key" | "url">,
  build: RunnerBuild,
  signal: AbortSignal,
  write: (data: Uint8Array<ArrayBuffer>) => Promise<void>,
  progress: (percent: number) => void,
) {
  checkBuild(build);
  const payload = { id: build.id };
  const manifest = await runnerCall<Manifest>(
    config,
    "manifest",
    payload,
    signal,
  ).catch((error) => {
    if (
      error instanceof HttpError &&
      /Unknown runner route|Only the server owner can pair/i.test(error.message)
    )
      throw Error(
        "Update the sync server to enable verified private downloads.",
      );
    throw error;
  });
  if (
    manifest.bytes !== build.bytes ||
    manifest.name !== build.name ||
    !Array.isArray(manifest.parts) ||
    manifest.parts.length !== Math.ceil(build.bytes / BUILD_CHUNK) ||
    manifest.parts.some(
      (id) => typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id),
    )
  )
    throw Error(
      "Unexpected build information. Refresh Recent builds and retry.",
    );
  const response = await request(
    endpoint(config.url) + "/v1/runners/download",
    { method: "POST", body: JSON.stringify(payload) },
    config.key,
    signal,
    1800000,
  );
  if (!response.body)
    throw Error("Could not read the build. Retry the download.");
  await receiveBuild(response.body, manifest, signal, write, progress);
}
