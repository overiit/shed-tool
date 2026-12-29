export const knownTools = [
  "git",
  "bun",
  "node",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "cargo",
  "rustc",
  "go",
  "dotnet",
  "make",
  "cmake",
  "ninja",
  "python",
  "python3",
  "java",
  "gradle",
  "godot",
  "godot4",
  "blender",
  "unity",
  "xcodebuild",
  "powershell",
  "pwsh",
  "bash",
  "sh",
  "docker",
] as const;
export type BuildTool = (typeof knownTools)[number];
export type BuildCheck = {
  git: boolean;
  lfs: boolean;
  checkout: boolean;
  helper: boolean;
  temporary: boolean;
  disk: "low" | "ok" | "unknown";
  tools: ({ name: BuildTool; found: boolean } | null)[];
};
export function validCheck(value: unknown, count: number): value is BuildCheck {
  if (!value || typeof value !== "object") return false;
  const v = value as BuildCheck;
  return (
    Object.keys(v).length === 7 &&
    ["ok", "low", "unknown"].includes(v.disk) &&
    [v.git, v.lfs, v.checkout, v.helper, v.temporary].every(
      (x) => typeof x === "boolean",
    ) &&
    Array.isArray(v.tools) &&
    v.tools.length === count &&
    count <= 32 &&
    v.tools.every(
      (t) =>
        t === null ||
        (typeof t === "object" &&
          Object.keys(t).length === 2 &&
          typeof t.found === "boolean" &&
          knownTools.includes(t.name)),
    )
  );
}
