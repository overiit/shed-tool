export type Suggestion = {
  title: string;
  command: string;
  scripts?: string[];
};
type Kind =
  | "Godot"
  | "Unity"
  | "Unreal"
  | "JavaScript"
  | "Rust"
  | "Go"
  | ".NET"
  | "Python"
  | "Other";
export function profile(paths: string[]): Kind {
  if (paths.some((p) => p === "project.godot" || p.endsWith("/project.godot")))
    return "Godot";
  if (paths.includes("ProjectSettings/ProjectVersion.txt")) return "Unity";
  if (paths.some((p) => p.endsWith(".uproject"))) return "Unreal";
  if (paths.includes("package.json")) return "JavaScript";
  if (paths.includes("Cargo.toml")) return "Rust";
  if (paths.includes("go.mod")) return "Go";
  if (paths.filter((p) => /^[^/]+\.(?:slnx?|csproj)$/.test(p)).length === 1)
    return ".NET";
  if (
    paths.some((p) =>
      ["pyproject.toml", "pytest.ini", "requirements.txt"].includes(p),
    )
  )
    return "Python";
  return "Other";
}
const managers = {
  bun: ["bun.lock", "bun.lockb"],
  npm: ["package-lock.json", "npm-shrinkwrap.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
};
function manager(paths: string[], value: unknown) {
  if (value !== undefined) {
    const match =
      typeof value === "string" &&
      /^(bun|npm|pnpm|yarn)(?:@[^\s]+)?$/.exec(value);
    if (!match)
      throw Error("The package manager in package.json is not supported.");
    return match[1];
  }
  const found = Object.entries(managers).filter(([, locks]) =>
    locks.some((p) => paths.includes(p)),
  );
  if (found.length > 1)
    throw Error(
      "Multiple package managers found. Check the lockfiles or ask an agent to review this project.",
    );
  return found[0]?.[0] ?? "npm";
}
const known = [
  ["dev", "Development run"],
  ["start", "Run"],
  ["build", "Build"],
  ["test", "Test"],
  ["test:unit", "Unit tests"],
  ["typecheck", "Type check"],
  ["check", "Check"],
  ["lint", "Lint"],
];
function fromPackage(paths: string[], text: string) {
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("Could not parse package.json. Check the JSON and try again.");
  }
  const runner = manager(paths, data?.packageManager);
  const scripts = data?.scripts;
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts))
    return [];
  return known.flatMap(([key, title]) => {
    const body = scripts[key];
    if (
      typeof body !== "string" ||
      !body.trim() ||
      /no test specified/i.test(body)
    )
      return [];
    const hooks = ["pre" + key, key, "post" + key].filter(
      (name) => typeof scripts[name] === "string",
    );
    return [
      {
        title,
        command: runner + " run " + key,
        scripts: hooks.map(
          (name) =>
            name +
            " = " +
            JSON.stringify(scripts[name]).replace(
              /[\u202a-\u202e\u2066-\u2069]/g,
              (ch) => "\\u" + ch.charCodeAt(0).toString(16),
            ),
        ),
      },
    ];
  });
}
export function suggestions(
  kind: Kind,
  paths: string[],
  manifest = "",
): Suggestion[] {
  switch (kind) {
    case "JavaScript":
      return fromPackage(paths, manifest);
    case "Rust":
      return [
        { title: "Build", command: "cargo build" },
        ...(paths.includes("src/main.rs")
          ? [{ title: "Run", command: "cargo run" }]
          : []),
        { title: "Test", command: "cargo test" },
        { title: "Check", command: "cargo check" },
      ];
    case "Go":
      return [
        { title: "Build", command: "go build ./..." },
        { title: "Test", command: "go test ./..." },
      ];
    case ".NET":
      return [
        { title: "Build", command: "dotnet build" },
        { title: "Test", command: "dotnet test" },
      ];
    case "Python":
      return paths.includes("pytest.ini")
        ? [{ title: "Test", command: "python -m pytest" }]
        : [];
    default:
      return [];
  }
}
