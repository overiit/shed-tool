import { test, expect } from "bun:test";
import { buildHelp, setupTip } from "../src/build-help";
import type { Message } from "../src/state";

function failed(text: string, output: string[] = []) {
  return {
    state: "failed",
    text,
    remoteAction: { name: "Build", stage: "running", zip: true },
    events: output.map((text) => ({ type: "tool", text })),
  } as Message;
}

test("recognizes missing tools from Windows, PowerShell and Unix without repeating logs", () => {
  for (const [text, product] of [
    [
      "'godot.exe' is not recognized as an internal or external command",
      "Godot",
    ],
    ["The term 'dotnet' is not recognized as the name of a cmdlet", ".NET"],
    ["/bin/sh: 1: pnpm: not found", "pnpm"],
    ["build: cargo: command not found", "Cargo"],
    ["'npm.cmd' is not recognized as an internal command", "npm"],
    ["/usr/bin/env: node: No such file or directory", "Node.js"],
    ["confidential: command not found", "a required tool"],
  ]) {
    const answer = buildHelp(
      failed("Export exited with code 1", [text + " /home/secret/project"]),
    );
    expect(answer?.title).toContain(product);
    expect(JSON.stringify(answer)).not.toMatch(/secret|confidential|\/home/);
  }
});

test("separates project tools and missing package scripts", () => {
  for (const line of [
    "sh: vite: not found",
    "'tsc' is not recognized as an internal command",
  ])
    expect(
      buildHelp(failed("Export exited with code 1", [line]))?.advice,
    ).toContain("restore project dependencies");
  for (const line of [
    'Script not found "build"',
    'Command "build" not found',
    'npm ERR! Missing script: "build"',
  ])
    expect(
      buildHelp(failed("Export exited with code 1", [line]))?.advice,
    ).toContain("package.json");
});
test("separates checkout, command, package and transfer problems", () => {
  for (const [message, title, destination] of [
    [
      "Commit unavailable on runner. Push the branch or update its checkout first.",
      "Make this version available",
      "changes",
    ],
    [
      "Runner patches are limited to 24 MiB encoded.",
      "Make this version available",
      "changes",
    ],
    [
      "Git LFS content is missing on this runner.",
      "Check the runner",
      "runner",
    ],
    [
      "Workspace changed since the runner started.",
      "Your files changed",
      "changes",
    ],
    [
      "Error: Cannot find module '/demo/scripts/build.js'",
      "Check the project files",
      "files",
    ],
    ["Cannot find module 'sharp'", "Check project dependencies", "runner"],
    [
      "Godot export template not found",
      "Check the Godot export templates",
      "runner",
    ],
    ["No export preset found", "Check the export preset", "files"],
    [
      "Add build/desktop to .gitignore before building. No build was sent.",
      "Choose a fresh output folder",
      "files",
    ],
    [
      "Build ZIP unavailable. Build output missing: desktop.",
      "Check where the build was saved",
      "runner",
    ],
    [
      "Build ZIP unavailable. Not enough disk space on the runner.",
      "Check free space",
      "runner",
    ],
    [
      "Build ZIP unavailable. Remove hidden files, hidden folders and credentials from the build.",
      "Check what the ZIP contains",
      "runner",
    ],
    ["Build ZIP unavailable. HTTP 500", "Check the build transfer", "runner"],
    ["Unknown error", "Review the failed step", "runner"],
  ] as const) {
    const help = buildHelp(failed(message));
    expect(help?.title).toContain(title);
    expect(help?.destination).toBe(destination);
  }
});
test("no advice to restart a pending, interrupted or uncertain job", () => {
  const message = failed("Build exited with code 127");
  for (const contact of [
    "expired",
    "unknown",
    "unsent",
    "cancelled",
    "retrying",
    "stopping",
  ] as const) {
    message.remoteAction!.contact = contact;
    expect(buildHelp(message)).toBeUndefined();
  }
  delete message.remoteAction!.contact;
  message.runnerOrigin = { url: "test", keyId: "owner", project: "test" };
  expect(buildHelp(message)).toBeUndefined();
  message.remoteAction!.artifact = message.runnerOrigin;
  delete message.runnerOrigin;
  expect(buildHelp(message)?.title).toContain("runner returned a ZIP");
  for (const state of ["working", "done", "interrupted"] as const) {
    message.state = state;
    expect(buildHelp(message)).toBeUndefined();
  }
});
test("only reads bounded runner output and renders trusted setup prompts", () => {
  const message = failed("Command failed", [
    "node: not found",
    ...Array(81).fill("a".repeat(9000)),
  ]);
  expect(buildHelp(message)?.title).toContain("Review the failed step");
  expect(setupTip("godot4 --headless")).toContain("export");
  expect(setupTip("npm run build")).toContain("dependencies");
  expect(setupTip("./script")).toContain("Ignored files");
});

test("last diagnostic wins over incidental messages, direct errors take precedence", () => {
  expect(
    buildHelp(
      failed("Export exited with code 1", [
        "rm: dist: No such file or directory",
        "error TS1005: missing semicolon",
      ]),
    )?.title,
  ).toBe("Review the failed step");
  expect(
    buildHelp(
      failed("Export exited with code 1", [
        "npm: command not found",
        "cp: dist: No such file or directory",
      ]),
    )?.title,
  ).toContain("npm");
  expect(
    buildHelp(failed("Export exited with code 1", ['Command "vite" not found']))
      ?.advice,
  ).toContain("restore dependencies");
  expect(
    buildHelp(
      failed("Export exited with code 1", [
        "Loading export_presets.cfg",
        "Error: not found",
      ]),
    )?.title,
  ).toBe("Review the failed step");
  expect(
    buildHelp(
      failed("Export exited with code 127", [
        "Cannot find module 'sharp'",
        "x".repeat(9000) + "\n/bin/sh: godot: command not found",
      ]),
    )?.title,
  ).toContain("Godot");
  expect(
    buildHelp(
      failed("Access denied", [
        "Loading export_presets.cfg",
        "node: not found",
      ]),
    )?.title,
  ).toContain("Check access");
  expect(
    buildHelp(
      failed("Export exited with code 1", [
        "Loading export_presets.cfg",
        "node: not found",
        "warning: missing export preset",
      ]),
    )?.title,
  ).toContain("Node.js");
});

test("recognizes missing project-local scripts and distinguishes package imports", () => {
  for (const line of [
    "'scripts\\build.cmd' is not recognized as an internal or external command",
    "The term '.\\build.ps1' is not recognized as the name of a cmdlet",
    "./build.sh: not found",
    "/bin/sh: 1: ./export: not found",
    "error TS2307: Cannot find module './Foo'",
  ])
    expect(
      buildHelp(failed("Export exited with code 127", [line]))?.destination,
    ).toBe("files");
  expect(
    buildHelp(failed("error TS2307: Cannot find module 'sharp'"))?.title,
  ).toContain("dependencies");
  expect(
    buildHelp(failed("This project doesn't have an export_presets.cfg file"))
      ?.title,
  ).toContain("export preset");
  expect(
    buildHelp(
      failed("Build entry point exited with code 1", [
        "Godot: installing export templates",
      ]),
    )?.title,
  ).toContain("Review the failed step");
  expect(
    buildHelp(
      failed("Export encrypted build exited with code 1", ["node: not found"]),
    )?.title,
  ).toContain("Node.js");
});
