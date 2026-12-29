import {
  BUILD_CHUNK,
  hash,
  endpoint,
  request,
  HttpError,
  pause,
  type Config,
} from "./client";
import { runnerCall, portablePath, type RunnerBuild } from "./runner-api";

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
  if (build.name.startsWith(".")) throw Error("Hidden ZIP filename.");
  portablePath(build.name);
}
type Manifest = { name: string; bytes: number; parts: string[] };
export async function readPart(
  stream: ReadableStream<Uint8Array>,
  bytes: number,
  id: string,
  first: boolean,
  signal: AbortSignal,
) {
  if (bytes < 1 || bytes > BUILD_CHUNK) throw Error("Invalid build part size.");
  const block = new Uint8Array(bytes);
  const reader = stream.getReader();
  let at = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > bytes - at)
        throw Error("Unexpected data after build.");
      block.set(value, at);
      at += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  signal.throwIfAborted();
  if (at !== bytes) throw Error("Incomplete download. Please retry.");
  if (
    (first &&
      (block[0] !== 80 ||
        block[1] !== 75 ||
        block[2] !== 3 ||
        block[3] !== 4)) ||
    (await hash(block.buffer)) !== id
  )
    throw Error("Build verification failed. Retry the download.");
  return block;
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
  let saved = 0;
  for (const [part, id] of manifest.parts.entries()) {
    const bytes = Math.min(BUILD_CHUNK, manifest.bytes - saved);
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      let verified: Uint8Array<ArrayBuffer> | undefined;
      try {
        const response = await request(
          endpoint(config.url) + "/v1/runners/download",
          { method: "POST", body: JSON.stringify({ ...payload, part }) },
          config.key,
          signal,
          300000,
        );
        if (!response.body)
          throw Error("Could not read the build. Retry the download.");
        verified = await readPart(response.body, bytes, id, part === 0, signal);
      } catch (error) {
        const transient =
          error instanceof HttpError
            ? error.code === 429 || error.code >= 500
            : error instanceof TypeError ||
              (error instanceof DOMException &&
                error.name === "TimeoutError") ||
              (error instanceof Error &&
                error.message.startsWith("Incomplete download"));
        if (!transient || attempt >= 3 || signal.aborted) throw error;
        await pause(signal, 500 * 2 ** attempt);
        continue;
      }

      signal.throwIfAborted();
      await write(verified);
      saved += bytes;
      progress(Math.floor((100 * saved) / manifest.bytes));
      break;
    }
  }
  signal.throwIfAborted();
}
