import type { Attachment } from "./media";

export type SavedPrompt = { title: string; body: string };

export const setupPrompts: SavedPrompt[] = [
  {
    title: "Project actions",
    body: "Find how to launch, build, and test this project. For each documented command output one plain line starting with SHED_ACTION: Title | command. No bullets or code fences. Do not run commands. Identify any missing prerequisites.",
  },
  {
    title: "Repository health",
    body: "Check the Git configuration, remotes, ignored build outputs, LFS use and missing prerequisites. Suggest setup steps for my OS.",
  },
  {
    title: "Project guide",
    body: "Draft a concise contributor guide covering folder conventions, project-specific practices and how to verify changes.",
  },
  {
    title: "Asset inventory",
    body: "Identify important media folders, file types and any gaps in asset licensing records.",
  },
];

export function projectSetup(picked: number[]): SavedPrompt {
  return {
    title: "Project setup",
    body: [
      "Review this checkout without changing anything.",
      ...picked.map((index) => setupPrompts[index].body),
    ].join("\n\n"),
  };
}

export const defaultSetup = [0, 1];
export const builtInPrompts: SavedPrompt[] = [
  projectSetup(defaultSetup),
  ...setupPrompts,
  {
    title: "Review changes",
    body: "Review staged, unstaged and new files in this workspace. Flag likely defects with file locations and reproduction steps. List any remaining test gaps. Do not edit files.",
  },
  {
    title: "Check for regressions",
    body: "Compare this workspace with its starting revision. Identify affected workflows, run relevant safe local checks and explain what still needs manual testing. Do not change project files or publish anything.",
  },
];

export function withPrompts(text: string, attachments: Attachment[]) {
  const prompts = attachments.flatMap((item) =>
    item.prompt && item.prompt.body !== text
      ? [item.prompt.title + "\n" + item.prompt.body]
      : [],
  );
  return [text, ...prompts].join("\n\n");
}
