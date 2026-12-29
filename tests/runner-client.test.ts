import { afterEach, expect, test } from "bun:test";
import { Workspace } from "../src/session";
import { blank, type Message } from "../src/state";
import {
  runRemote,
  recoverRunner,
  cancelRunner,
  watchRunner,
  type Target,
} from "../src/runner-client";
import { actionStatus, elapsedTime } from "../src/RunnerProgress";
import { VERSION, serverHeaders } from "../sync/version";

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const oldFetch = globalThis.fetch;
const now = Date.now;
afterEach(() => {
  globalThis.fetch = oldFetch;
  Date.now = now;
  if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

const config = {
  url: "http://127.0.0.1:8123",
  projectId: "abc",
  key: "test",
  nickname: "Sam",
};
const origin = { url: config.url, project: "abc", keyId: "owner" };
const ready = {
  state: "done",
  result: { build: { name: "build.zip" }, text: "Finished" },
};
function fixture(
  action: boolean,
  status: (attempt: number) => Record<string, unknown> | number,
  options: {
    apply?: () => Promise<void>;
    submit?: () => void;
    cancel?: string | number;
  } = {},
) {
  const device = {
    id: "device",
    name: "Studio",
    platform: "linux / x64",
    approved: true,
    online: true,
    seen: now(),
    access: "owner",
    actions: ["Export"],
    builds: ["Export"],
  };
  const target: Target = {
    config,
    device,
    action: action ? "Export" : undefined,
    review: action ? { head: "head", tree: "tree", count: 0 } : undefined,
  };
  const message: Message = {
    id: "remote-id",
    thread: "design",
    branch: "main",
    role: "assistant",
    author: "Studio",
    text: "",
    at: now(),
    events: [],
    attachments: [],
    state: "working",
    runnerOrigin: origin,
    remoteAction: action
      ? {
          name: "Export",
          device: device.name,
          platform: device.platform,
          stage: "local",
          zip: true,
        }
      : undefined,
  };
  const calls = { submit: 0, cancel: 0, status: 0, apply: 0 };
  const json = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: serverHeaders });
  globalThis.fetch = (async (url: string) => {
    switch (new URL(url).pathname) {
      case "/v1/version":
        return json(VERSION);
      case "/v1/runners":
        return json([device]);
      case "/v1/runners/submit":
        calls.submit++;
        options.submit?.();
        return json({});
      case "/v1/runners/cancel":
        calls.cancel++;
        if (typeof options.cancel === "number")
          return json({ error: "unavailable" }, options.cancel);
        return json({ state: options.cancel || "cancelled" });
      case "/v1/runners/status": {
        const page = status(++calls.status);
        return typeof page === "number"
          ? json({ error: "offline" }, page)
          : json({ events: [], after: 0, more: false, result: {}, ...page });
      }
      default:
        return json({}, 404);
    }
  }) as unknown as typeof fetch;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (_cmd: string, { op }: { op: string }) => {
          if (op === "runnerSnapshot")
            return { head: "head", tree: "tree", patch: "" };
          if (op !== "runnerApply") throw Error("Unexpected native operation");
          calls.apply++;
          await options.apply?.();
        },
      },
    },
  });
  const ws = new Workspace(
    "root",
    blank(),
    () => {},
    () => {},
  );
  const preparation = new AbortController();
  const job = {
    remote: target,
    message,
    preparation,
    stop: false,
    complete: Promise.resolve(),
    started: true,
  };
  ws.jobs.set("root", job);
  const run = () => {
    const result = runRemote(
      target,
      "root",
      message,
      { id: message.id, history: [], readOnly: false },
      preparation.signal,
      (line) => message.events.push(line),
      async () => {},
    );
    job.complete = result.then(
      () => {},
      () => {},
    );
    return result;
  };
  return { ws, job, run, message, calls };
}

test("build duration includes setup and transfer once, including legacy replies", async () => {
  const { message, run } = fixture(true, () => ready);
  const action = message.remoteAction!;
  expect(elapsedTime(message, message.at + 500)).toBe("Under 1s");
  await run();
  message.state = "done";
  expect(action.artifact).toEqual(origin);
  action.ended = message.at + 950;
  expect(elapsedTime(message, message.at + 9000)).toBe("Under 1s");
  action.ended = message.at + 63000;
  expect(elapsedTime(message, message.at + 72000)).toBe("1m 3s");
  message.text =
    "Export finished in 1s. Open Runners > Recent builds within 24 hours.";
  expect(elapsedTime(message, message.at + 72000)).toBeUndefined();
  delete action.ended;
  message.text = "Recovered build";
  expect(elapsedTime(message, message.at + 72000)).toBeUndefined();
});
test("changed files or a different commit invalidate runner command consent", async () => {
  for (const field of ["head", "tree"] as const) {
    const { job, run, calls, message } = fixture(true, () => ready);
    job.remote.review![field] = "changed";
    await expect(run()).rejects.toThrow("No workspace files were sent");
    expect(calls.submit).toBe(0);
    expect(message.runnerOrigin).toBeUndefined();
  }
});

for (const action of [false, true]) {
  const kind = action ? "action" : "agent";
  test(
    kind +
      " retries status only after sleep and accepts legacy stage-less replies",
    async () => {
      const { run, message, calls } = fixture(action, (n) => {
        if (n === 1) {
          Date.now = () => now() + 120000;
          return 503;
        }
        if (n === 2) return { state: "running" };
        return ready;
      });
      const result = await run();
      expect(result.text).toBe("Finished");
      if (action)
        expect(message.remoteAction?.source).toEqual({
          head: "head",
          tree: "tree",
          count: 0,
        });
      expect(calls).toMatchObject({ submit: 1, cancel: 0, status: 3 });
      expect(message.events.some((e) => e.text === "Runner reconnected")).toBe(
        true,
      );
      if (action) {
        expect(message.remoteAction?.stage).toBe("running");
        expect(message.remoteAction?.beat).toBeUndefined();
      }
    },
  );
  test(
    kind + " keeps the original job available when access is interrupted",
    async () => {
      const { run, message, calls } = fixture(action, () => 403);
      await expect(run()).rejects.toThrow("retrieve its result");
      expect(message.runnerOrigin).toEqual(origin);
      expect(calls).toMatchObject({ submit: 1, cancel: 0, status: 1 });
    },
  );
}

test("three stalled polls stop tracking without cancelling remote work", async () => {
  const clock = Object.getOwnPropertyDescriptor(performance, "now");
  let time = 0;
  Object.defineProperty(performance, "now", {
    configurable: true,
    value: () => time,
  });
  try {
    const { run, message, calls } = fixture(false, () => {
      time += 91000;
      return 503;
    });
    await expect(run()).rejects.toThrow("retrieve its result");
    expect(calls).toMatchObject({ submit: 1, cancel: 0, status: 3 });
    expect(message.runnerOrigin).toEqual(origin);
  } finally {
    if (clock) Object.defineProperty(performance, "now", clock);
    else Reflect.deleteProperty(performance, "now");
  }
});

for (const state of ["cancelled", "done"]) {
  test(
    "stop during submission only reports cancellation when confirmed: " + state,
    async () => {
      const { run, job, message, calls } = fixture(true, () => ready, {
        submit: () => job.preparation.abort(),
        cancel: state,
      });
      await expect(run()).rejects.toThrow();
      expect(calls).toMatchObject({ submit: 1, cancel: 1, status: 0 });
      expect(message.remoteAction?.contact).toBe(
        state === "cancelled" ? "cancelled" : "unknown",
      );
      expect(message.runnerOrigin).toEqual(
        state === "cancelled" ? undefined : { ...origin, recovery: "done" },
      );
    },
  );
}

test("cancellation stays unconfirmed during an outage and does not resubmit", async () => {
  const { run, job, message, calls } = fixture(true, () => ready, {
    submit: () => job.preparation.abort(),
    cancel: 503,
  });
  await expect(run()).rejects.toThrow();
  expect(calls).toEqual({ submit: 1, cancel: 3, status: 0, apply: 0 });
  expect(message.runnerOrigin).toEqual({ ...origin, recovery: "unconfirmed" });
  expect(actionStatus(message, Date.now())).toBe("Cancellation unconfirmed");
});
test("lost access and missing jobs do not suggest repeating cancellation", async () => {
  for (const cancel of [401, 404]) {
    const { run, job, message, calls } = fixture(true, () => ready, {
      submit: () => job.preparation.abort(),
      cancel,
    });
    await expect(run()).rejects.toThrow();
    expect(calls.cancel).toBe(1);
    expect(actionStatus(message, Date.now())).toBe(
      cancel === 404 ? "Job unavailable" : "Check server access",
    );
  }
});
test("an expired lease does not look like a completed job while watching", async () => {
  const { calls } = fixture(true, () => ({ state: "failed", expired: true }));
  const states: unknown[] = [];
  await watchRunner(config, "job", new AbortController().signal, (state) =>
    states.push(state),
  );
  expect(states).toEqual([{ end: "expired" }]);
  expect(calls).toEqual({ submit: 0, cancel: 0, status: 1, apply: 0 });
});
test("recovery stops on access loss or a change of identity", async () => {
  const { calls } = fixture(true, () => 403, { cancel: 403 });
  await expect(cancelRunner(config, "job")).rejects.toThrow();
  await watchRunner(config, "job", new AbortController().signal, (reading) =>
    expect(reading).toMatchObject({ stopped: true }),
  );
  expect(calls).toEqual({ submit: 0, cancel: 1, status: 1, apply: 0 });
  const transient = fixture(true, () => ready, { cancel: 503 });
  await expect(
    cancelRunner(config, "job", () => transient.calls.cancel === 0),
  ).rejects.toThrow("account changed");
  expect(transient.calls.cancel).toBe(1);
});

const edits = { ...ready, result: { ...ready.result, patch: btoa("changes") } };
test("stop during local apply waits for the completed build without cancelling it", async () => {
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const { run, job, ws, message, calls } = fixture(true, () => edits, {
    apply: () => {
      entered.resolve();
      return resume.promise;
    },
  });
  const result = run();
  await entered.promise;
  const stop = ws.stop("root");
  expect(actionStatus(message, now() + 15000)).toBe("Applying changes");
  expect(job.stop).toBe(false);
  expect(job.preparation.signal.aborted).toBe(false);
  resume.resolve();
  await stop;
  expect((await result).text).toBe("Finished");
  await ws.stop("root");
  expect(calls).toMatchObject({ apply: 1, cancel: 0 });
  expect(message.remoteAction?.artifact).toEqual(origin);
  expect(message.runnerOrigin).toBeUndefined();
  expect(message.remoteAction?.contact).toBeUndefined();
});
test("failed local application retains the successful ZIP and original patch", async () => {
  const { run, message, calls } = fixture(true, () => edits, {
    apply: async () => {
      throw Error("Local edits conflict.");
    },
  });
  const result = await run();
  expect(result.error).toContain("Local edits conflict. Attached");
  expect(calls.apply).toBe(1);
  expect(message.remoteAction?.artifact).toEqual(origin);
  expect(await message.attachments[0].file?.text()).toBe("changes");
});
test("recovery treats missing expected ZIP as failure and never applies pending edits", async () => {
  const { run, message, calls } = fixture(true, () => ({
    state: "done",
    result: { text: "Finished", patch: edits.result.patch },
  }));
  expect((await run()).error).toContain("no ZIP");
  const saved = await recoverRunner(config, message.id, true);
  expect(saved.failed).toBe(true);
  expect(saved.text).toContain("no ZIP");
  expect(saved.artifact).toBe(false);
  expect(saved.files.length).toBe(1);
  expect(calls.apply).toBe(0);
});
test("recovery distinguishes cancellation and heartbeat expiry", async () => {
  const { message, calls } = fixture(true, (n) =>
    n === 1
      ? { state: "cancelled" }
      : {
          state: "failed",
          result: { expired: true, error: "Runner stopped." },
        },
  );
  expect(await recoverRunner(config, message.id, true)).toMatchObject({
    cancelled: true,
    failed: false,
    expired: false,
  });
  expect(await recoverRunner(config, message.id, true)).toMatchObject({
    cancelled: false,
    failed: true,
    expired: true,
    text: "Runner stopped.",
  });
  expect(calls).toEqual({ apply: 0, cancel: 0, submit: 0, status: 2 });
});
