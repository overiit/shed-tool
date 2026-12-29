import { MAX_BUNDLE } from "../sync/protocol";

export async function receiveCopy(
  response: Promise<Response>,
  size: number,
  controller: AbortController,
  progress: (value: number) => void,
  idle = 60000,
) {
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BUNDLE)
    throw Error("Invalid project copy size.");
  let timer: ReturnType<typeof setTimeout>;
  const reset = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => controller.abort(Error("The download stalled. Please try again.")),
      idle,
    );
  };
  const signal = controller.signal;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const cancel = () => {
    void reader?.cancel().catch(() => {});
  };
  try {
    reset();
    signal.addEventListener("abort", cancel, { once: true });
    reader = (await response).body?.getReader();
    if (!reader) throw Error("The project copy is missing.");
    const bytes = new Uint8Array(size);
    let offset = 0;
    while (true) {
      signal.throwIfAborted();
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      if (part.value.length > bytes.length - offset)
        throw Error("The download exceeds its expected size.");
      if (part.value.length) {
        reset();
        bytes.set(part.value, offset);
        offset += part.value.length;
        progress(Math.floor((100 * offset) / bytes.length));
      }
    }
    if (offset !== bytes.length)
      throw Error("The download stopped early. Please try again.");
    return bytes;
  } catch (e) {
    if (signal.aborted)
      throw signal.reason instanceof Error &&
        signal.reason.name !== "AbortError"
        ? signal.reason
        : Error("Download cancelled.");
    throw e;
  } finally {
    signal.removeEventListener("abort", cancel);
    clearTimeout(timer!);
    cancel();
  }
}
