import { test, expect } from "bun:test";
import { receiveCopy } from "../src/project-transfer";
import { MAX_BUNDLE } from "../sync/protocol";

test("project downloads require the exact byte count and report progress", async () => {
  const results: number[] = [];
  const download = (size: number) =>
    receiveCopy(
      Promise.resolve(new Response(new Uint8Array(8))),
      size,
      new AbortController(),
      (n) => results.push(n),
    );
  expect((await download(8)).length).toBe(8);
  expect(results).toEqual([100]);
  await expect(download(7)).rejects.toThrow("exceeds");
  await expect(download(9)).rejects.toThrow("early");
  await expect(download(MAX_BUNDLE + 1)).rejects.toThrow("size");
});
test("stalled downloads and manual cancellations stop the stream", async () => {
  for (const manual of [true, false]) {
    let stopped = false;
    const controller = new AbortController();
    const response = new Response(
      new ReadableStream({
        cancel() {
          stopped = true;
        },
      }),
    );
    const result = receiveCopy(
      Promise.resolve(response),
      10,
      controller,
      () => {},
      30,
    );
    if (manual) controller.abort();
    await expect(result).rejects.toThrow(manual ? "cancelled" : "stalled");
    expect(stopped).toBe(true);
  }
});
