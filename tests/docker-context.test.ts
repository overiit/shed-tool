import { test, expect } from "bun:test";
import { posix } from "node:path";

function verifyContext(inputs: string[], ignore: string, dockerfile: string) {
  const rules = ignore
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  if (
    rules.shift() !== "**" ||
    rules.some((rule) => !rule.startsWith("!") || /[?*\[]/.test(rule))
  )
    throw Error("Keep .dockerignore as an explicit build allowlist.");
  const allow = new Set(rules);
  const stage = dockerfile
    .split(/^FROM\s+/im)
    .find((block) => /^[^\n]+\sAS\sbuild\s*$/im.test(block));
  if (!stage || !/^RUN\s+bun build sync\/server\.ts\b/m.test(stage))
    throw Error("Missing Docker server build stage.");
  const copies = stage
    .split(/^RUN\s+bun build\b/m, 1)[0]
    .split(/^WORKDIR\s+/m)
    .filter(
      (block) => block.startsWith("/build\n") || block.startsWith("/build\r\n"),
    )
    .join("\n")
    .split(/\r?\n/)
    .filter((line) => /^COPY\s+(?!--)/i.test(line))
    .flatMap((line) => {
      const [, ...paths] = line.trim().split(/\s+/);
      const target = paths.pop()!;
      return paths.filter((path) =>
        path.endsWith("/")
          ? posix.normalize(target) === posix.normalize(path)
          : posix.join(target, posix.basename(path)) === path,
      );
    });
  for (const input of inputs) {
    const source = input.replaceAll("\\", "/");
    if (source.startsWith("node_modules/")) continue;
    if (!allow.has("!" + source))
      throw Error("Missing Docker build input in .dockerignore: " + source);
    if (
      !copies.some((copy) =>
        copy.endsWith("/") ? source.startsWith(copy) : source === copy,
      )
    )
      throw Error(
        "Missing Dockerfile COPY into the build directory: " + source,
      );
  }
}

test("Docker includes the sync server bundle inputs", async () => {
  const bundle = await Bun.build({
    entrypoints: ["sync/server.ts"],
    target: "bun",
    metafile: true,
  });
  if (!bundle.success) throw new AggregateError(bundle.logs);
  if (!bundle.metafile) throw Error("Missing server bundle metadata.");
  const inputs = Object.keys(bundle.metafile.inputs);
  expect(inputs.map((path) => path.replaceAll("\\", "/"))).toContain(
    "sync/server.ts",
  );
  verifyContext(
    ["package.json", "bun.lock", ...inputs],
    await Bun.file(".dockerignore").text(),
    await Bun.file("Dockerfile").text(),
  );
});

test("a new server module must be allowed and copied to its original path", () => {
  const module = ["sync\\new.ts"];
  const allow = "**\n!sync/new.ts";
  const recipe = (copy: string) =>
    "FROM runtime AS build\nWORKDIR /build\n" +
    copy +
    "\nRUN bun build sync/server.ts";
  const copy = recipe("COPY sync/ sync/");
  expect(() => verifyContext(module, "**", copy)).toThrow(
    ".dockerignore: sync/new.ts",
  );
  expect(() => verifyContext(module, allow + "\nsync/", copy)).toThrow(
    "allowlist",
  );
  expect(() =>
    verifyContext(
      module,
      allow,
      recipe("RUN bun build sync/server.ts\nCOPY sync/ sync/"),
    ),
  ).toThrow("Dockerfile COPY");
  expect(() =>
    verifyContext(module, allow, recipe("COPY sync/ other/")),
  ).toThrow("Dockerfile COPY");
  expect(() =>
    verifyContext(module, allow, copy.replace("/build", "/elsewhere")),
  ).toThrow("Dockerfile COPY");
  expect(() =>
    verifyContext(
      module,
      allow,
      "FROM another\nWORKDIR /build\nCOPY sync/ sync/\n" + recipe(""),
    ),
  ).toThrow("Dockerfile COPY");
  verifyContext(module, allow, copy);
});
