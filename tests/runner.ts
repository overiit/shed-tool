if (process.argv[2] !== "--live")
  throw Error(
    "Pass --live to test a real local Codex session through a temporary runner.",
  );
process.exitCode = await Bun.spawn(
  [process.execPath, "test", "sync/runners.test.ts"],
  {
    env: { ...process.env, SHED_RUNNER_LIVE: "codex" },
    stdout: "inherit",
    stderr: "inherit",
  },
).exited;
export {};
