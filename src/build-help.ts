import type { Message } from "./state";

type Help = {
  title: string;
  advice: string;
  destination: "runner" | "changes" | "files";
};
const help = (
  title: string,
  advice: string,
  destination: Help["destination"] = "runner",
): Help => ({ title, advice, destination });

const tools: Record<string, string> = {
  godot: "Godot",
  godot4: "Godot",
  node: "Node.js",
  npm: "npm",
  pnpm: "pnpm",
  yarn: "Yarn",
  bun: "Bun",
  cargo: "Cargo",
  rustc: "Rust",
  dotnet: ".NET",
  python: "Python",
  python3: "Python",
  pip: "pip",
  cmake: "CMake",
  make: "Make",
  git: "Git",
  pwsh: "PowerShell",
  java: "Java",
  gradle: "Gradle",
  go: "Go",
  unity: "Unity",
  xcodebuild: "Xcode",
};
const missingTool =
  /(?:^|[:\s'"])([a-z][a-z0-9]{0,20})(?:\.(?:exe|cmd|ps1))?['"]?\s*(?::\s*(?:command\s+)?not found|is not recognized|ENOENT\b)/i;

function missing(tool?: string) {
  if (!tool || !Object.hasOwn(tools, tool))
    return help(
      "The runner may be missing a required tool",
      "Ask the runner owner to check the command name and restore project dependencies in the fresh folder. For a system tool, check that the runner account can find it.",
    );
  return help(
    "The runner may be missing " + tools[tool],
    "Ask the runner owner to check the tool is installed and available to the account running Shed. Restart the runner after changing its tools, then choose the action again.",
  );
}
function commandHelp(output: string) {
  if (
    /\b(?:missing|no|cannot find|couldn't find|not found|please install|must install)\b.{0,44}export templates?|export template.{0,100}(?:missing|not found|not installed|does not exist)/i.test(
      output,
    )
  )
    return help(
      "Check the Godot export templates",
      "On the runner, install export templates matching its Godot version and target platform. Then choose the export action again.",
    );
  if (
    /(?:no export preset|export[ _]presets?.{0,80}(?:missing|not found|invalid|does not exist)|(?:missing|no such file|invalid|cannot find|could not read|does not have|doesn't have).{0,100}export[ _]preset)/i.test(
      output,
    )
  )
    return help(
      "Check the export preset",
      "Confirm the project includes export_presets.cfg and the action uses the exact preset name. Keep signing keys and export credentials private.",
      "files",
    );
  if (
    /script not found ["']|command ["'][^"']{1,100}["'] not found|(?:npm|bun|yarn|pnpm).{0,84}(?:missing script|no such script)/i.test(
      output,
    )
  )
    return help(
      "Check the project script",
      "Open package.json and check the script name. If the command uses an installed project tool, ask the runner owner to restore dependencies in the fresh folder.",
      "files",
    );
  if (
    /cannot find (?:package|module) ['"](?![.\/]|[A-Za-z]:)|modulenotfounderror|no module named|(?:node_modules|dependencies).{0,60}(?:missing|does not exist|not installed)|error nu1101/i.test(
      output,
    )
  )
    return help(
      "Check project dependencies",
      "Each run starts in a fresh folder. Ask the runner owner to check the script and restore dependencies from the project's lockfile as part of the approved action.",
    );
  const envTool = output.match(
    /\benv:\s*[^a-z0-9/]{0,2}([a-z0-9]{1,24})[^a-z0-9/]{0,2}:\s*no such file or directory/i,
  )?.[1];
  const tool = (envTool || output.match(missingTool)?.[1])?.toLowerCase();
  if (tool && Object.hasOwn(tools, tool)) return missing(tool);
  const missingScript =
    /(?:\.(?:ps1|bat|cmd|sh|bash|mjs|cjs|js|ts|py)|(?:^|\s|['"])\.{1,2}[\\/][^\r\n:]{1,160})['"]?(?:\s+is not recognized|:\s*(?:command\s+)?not found)/i.test(
      output,
    );
  if (
    missingScript ||
    (!envTool &&
      /(?:no such file or directory|cannot find (?:the )?(?:file|path)|cannot find module ['"](?:[.\/]|[a-z]:)|missing project\.godot|could not find .{0,36}(?:cargo\.toml|package\.json)|script file .{0,84}does not exist|project file does not exist|res:\/\/.{1,100}(?:not found|missing)|no project\.godot)/i.test(
        output,
      ))
  )
    return help(
      "Check the project files",
      "Confirm the build script and project files exist, with matching capitalization. Paths start at the project folder. Save edits first. Ignored files stay on this computer.",
      "files",
    );
  if (
    (tool &&
      !/^(?:error|file|warning|path|module|resource|fatal|package|not|failed)$/i.test(
        tool,
      )) ||
    /command not found|is not recognized as (?:an internal|the name)|no .{0,100}sdk.{0,100}installed/i.test(
      output,
    )
  ) {
    return missing(tool);
  }
  if (
    /permission denied|access (?:is )?denied|execution of scripts is disabled|running scripts is disabled|eacces\b/i.test(
      output,
    )
  )
    return help(
      "Check access on the runner",
      "Ask the runner owner to check the approved script and folder permissions for its account. Keep security settings enabled.",
    );
  if (
    /(?:enospc\b|not enough disk space|no space left|disk full)/i.test(output)
  )
    return help(
      "Check free space",
      "Ask the runner owner to check available storage for the workspace and packaged build before starting again.",
    );
}

export function buildHelp(message: Message): Help | undefined {
  const job = message.remoteAction;
  if (!job || message.state !== "failed" || job.contact || message.runnerOrigin)
    return;
  const text = message.text
    .slice(-4000)
    .replace(/^[^\n]*? exited with code /i, "exited with code ");
  if (job.artifact)
    return help(
      "The runner returned a ZIP",
      "Check the build below before starting again. Review any returned patch alongside your changes before applying edits.",
      "changes",
    );
  if (
    /commit unavailable on runner|commit and push this workspace|invalid base commit|runner patches are limited|runner payload exceeds/i.test(
      text,
    )
  )
    return help(
      "Make this version available",
      "Review changes and save a commit. If you have a shared Git remote, push the branch. Otherwise ask the runner owner to update its project to the same commit.",
      "changes",
    );
  if (
    /finish the pending git operation|finish (?:merge|rebase|cherry-pick)|resolve conflicts first/i.test(
      text,
    )
  )
    return help(
      "Finish the current Git operation",
      "Open Changes and resolve any conflicts. Complete or cancel the pending operation before using a runner.",
      "changes",
    );
  if (/workspace changed since|runner patch had no effect/i.test(text))
    return help(
      "Your files changed during the run",
      "Review the returned patch alongside your current files. Keep any edits you still need before starting another job.",
      "changes",
    );
  if (
    /git lfs|git-lfs|lfs (?:content|object)|snapshot differs on runner|complete checkout/i.test(
      text,
    )
  )
    return help(
      "Check the runner's copy of the project",
      "Ask its owner to check that all project files and large assets are available on the runner, including Git LFS downloads. Check line endings if the copies still differ.",
    );
  if (
    /add .{1,1050} to \.gitignore before building|build output already exists/i.test(
      text,
    )
  )
    return help(
      "Choose a fresh output folder",
      "Have the runner owner choose a dedicated output folder that is not already in the project. Its path must be listed in .gitignore so generated files stay out of Changes.",
      "files",
    );
  if (
    /build output (?:missing|folder is empty)|returned no zip|select the folder containing the build/i.test(
      text,
    )
  )
    return help(
      "Check where the build was saved",
      "Ask the runner owner to match the output setting to the folder or ZIP the command actually creates. Check spelling and capitalization, then restart the runner with that setting.",
    );
  if (
    /(?:hidden files|credentials from the build|without links|incompatible filename|invalid zip|encrypted|unsupported filename|build entry )/i.test(
      text,
    )
  )
    return help(
      "Check what the ZIP contains",
      "Package only the finished app. Ask the runner owner to exclude credentials, hidden files, links and duplicate names. Keep the original files intact.",
    );
  if (
    /build folder (?:is too large|exceeds)|zip archive up to|build exceeds|65,535 entries/i.test(
      text,
    )
  )
    return help(
      "Reduce the build size",
      "Exclude caches and intermediate files. For large builds, ask the runner owner to produce a ZIP up to 8 GiB including unpacked contents.",
    );
  if (
    /build zip unavailable|build transfer failed/i.test(text) ||
    job.stage === "uploading"
  )
    return (
      commandHelp(text) ||
      help(
        "Check the build transfer",
        "Ask the runner owner to check the server connection and look for retained files in the runner terminal before starting a new build.",
      )
    );
  if (
    /runner offline|runner busy|runner unavailable|no longer offers|unavailable action|output settings changed|update shed on the runner/i.test(
      text,
    )
  )
    return help(
      "Check the selected computer",
      "Open Runners and check for a ready device offering this action. Ask its owner to review updates, access and saved commands if it is missing.",
    );
  if (/timed out|timeout exceeded/i.test(text))
    return help(
      "Check the time limit",
      "Ask the runner owner to check for a stalled command or a prompt waiting for input. A long build may need more time.",
    );
  const primary = commandHelp(text);
  if (primary) return primary;
  for (const event of message.events.slice(-80).reverse()) {
    if (event.type !== "tool" && event.type !== "error") continue;
    for (const line of event.text.slice(-512).split(/\r?\n/).reverse()) {
      if (!line || /^\s*(?:warning|info)\b/i.test(line)) continue;
      if (/^\s*(?:cp|rm|mv):.{0,450}no such file or directory/i.test(line))
        continue;
      const tip = commandHelp(line);
      if (tip) return tip;
    }
  }
  if (/exited with code (?:127|9009)\b/.test(text)) return missing();
  return help(
    "Review the failed step",
    message.events.length
      ? "Open the runner log below and look for the first error. Ask the runner owner to check that the command works in a fresh project folder before trying again."
      : "Check the runner connection and ask its owner to review the last job in the runner terminal before trying again.",
  );
}

export function setupTip(command: string) {
  if (/\bgodot(?:4)?(?:\.exe)?\b/i.test(command))
    return "Check Godot, matching export templates and the project preset on this computer. Import assets in the fresh folder before export if the project needs it.";
  if (/\b(?:npm|pnpm|yarn|bun|node)(?:\.exe)?\b/i.test(command))
    return "Check the runtime and package manager on this computer. Ignored node_modules folders are not copied. The approved command needs to restore any dependencies it uses.";
  return "Each job starts in a fresh folder. Check the tools are installed here and the project includes the script. Ignored files and local caches are not copied.";
}
