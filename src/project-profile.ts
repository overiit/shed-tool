import { entry, type Project } from "./state";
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
  | "Tauri"
  | "Go"
  | ".NET"
  | "Python"
  | "Other";
export function profiles(paths: string[]): Kind[] {
  if (paths.includes("ProjectSettings/ProjectVersion.txt")) return ["Unity"];
  if (paths.some((p) => /^[^/]+\.uproject$/.test(p))) return ["Unreal"];
  const kinds: Kind[] = [];
  if (paths.includes("package.json")) kinds.push("JavaScript");
  if (
    paths.includes("src-tauri/Cargo.toml") &&
    paths.some((p) =>
      [
        "src-tauri/tauri.conf.json",
        "src-tauri/tauri.conf.json5",
        "src-tauri/Tauri.toml",
      ].includes(p),
    )
  )
    kinds.push("Tauri");
  if (paths.includes("Cargo.toml")) kinds.push("Rust");
  if (paths.includes("go.mod")) kinds.push("Go");
  if (paths.some((p) => /^[^/]+\.(?:slnx?|csproj)$/.test(p)))
    kinds.push(".NET");
  if (
    paths.some((p) =>
      ["pyproject.toml", "pytest.ini", "requirements.txt"].includes(p),
    )
  )
    kinds.push("Python");
  if (paths.some((p) => p === "project.godot" || p.endsWith("/project.godot")))
    return ["Godot", ...kinds];
  if (kinds.length) return kinds;
  if (paths.some((p) => p.endsWith(".uproject"))) return ["Unreal"];
  return ["Other"];
}
export function canDiscover(kinds: Kind[]) {
  return kinds.some(
    (kind) => !["Other", "Unity", "Unreal", "Godot"].includes(kind),
  );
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
  ["verify", "Verify"],
  ["preview", "Preview build"],
  ["test:ci", "CI tests"],
];
export function scriptKey(command: string) {
  return /^(?:bun|npm|pnpm|yarn)[ \t]+run[ \t]+([a-zA-Z0-9][a-zA-Z0-9:_-]{0,80})$/.exec(
    command.trim(),
  )?.[1];
}

function manifest(text: string) {
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("Could not parse package.json. Check the JSON and try again.");
  }
  return data;
}
function scriptLines(scripts: Record<string, string>, key: string) {
  const hooks = ["pre" + key, key, "post" + key].filter(
    (name) => Object.hasOwn(scripts, name) && typeof scripts[name] === "string",
  );
  if (hooks.some((name) => scripts[name].length > 8192))
    throw Error(
      "A package script is too long to preview. Inspect package.json before running it.",
    );
  return hooks.map(
    (name) =>
      name +
      " = " +
      JSON.stringify(scripts[name]).replace(
        /[\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,
        (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"),
      ),
  );
}

export function previewScript(key: string, text: string) {
  const scripts = manifest(text)?.scripts;
  if (
    !scripts ||
    typeof scripts !== "object" ||
    Array.isArray(scripts) ||
    !Object.hasOwn(scripts, key) ||
    typeof scripts[key] !== "string" ||
    !scripts[key].trim()
  )
    throw Error(
      "No matching script in this workspace. Check the command before running it.",
    );
  return scriptLines(scripts, key);
}

function fromPackage(
  paths: string[],
  text: string,
  notice?: (value: string) => void,
) {
  const data = manifest(text);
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
    try {
      return [
        {
          title,
          command: runner + " run " + key,
          scripts: scriptLines(scripts, key),
        },
      ];
    } catch (e) {
      notice?.(
        "Skipped " + key + ". " + (e instanceof Error ? e.message : String(e)),
      );
      return [];
    }
  });
}
export function suggestions(
  kind: Kind,
  paths: string[],
  manifest = "",
  notice?: (value: string) => void,
): Suggestion[] {
  switch (kind) {
    case "JavaScript":
      return fromPackage(paths, manifest, notice);
    case "Tauri":
      return [
        {
          title: "Desktop check",
          command: "cargo check --manifest-path src-tauri/Cargo.toml",
        },
        {
          title: "Desktop tests",
          command: "cargo test --manifest-path src-tauri/Cargo.toml",
        },
      ];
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
      if (paths.filter((p) => /^[^/]+\.(?:slnx?|csproj)$/.test(p)).length !== 1)
        throw Error(
          "Multiple .NET projects found. Choose the project to build in a custom action.",
        );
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

export async function saveDiscovered(
  p: Project,
  items: Suggestion[],
  flush: () => Promise<unknown>,
) {
  const commands = new Set(
    p.entries
      .filter((row) => row.type === "action" && !row.deleted)
      .map((row) => row.body.trim()),
  );
  const added = items.map((item) => {
    if (commands.has(item.command))
      throw Error("The project changed. Check again.");
    commands.add(item.command);
    return {
      ...entry("action", item.title, item.command),
      localOnly: true,
      privateAction: true,
      actionGroup: "Project scripts",
    };
  });
  p.entries.push(...added);
  try {
    await flush();
  } catch (error) {
    p.entries = p.entries.filter((row) => !added.some((item) => item === row));
    throw error;
  }
}
