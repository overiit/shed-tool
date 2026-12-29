import type { Repo, Tree } from "./native";
import type { Project } from "./state";

export const treeKey = (tree: Pick<Tree, "branch" | "head">) =>
  tree.branch || "detached-" + tree.head.slice(0, 8);

export function inShed(p: Project, tree: Tree) {
  const name = treeKey(tree);
  return (
    p.openedPaths?.includes(tree.path) ||
    Object.hasOwn(p.active, name) ||
    Object.hasOwn(p.titles, name) ||
    p.workspaceModes?.[tree.path] === "pinned"
  );
}

export type BranchChoice = {
  ref: string;
  name: string;
  head: string;
  tree?: Tree;
  remote: boolean;
};

export function branchChoices(repo: Repo, active: Tree[]) {
  const open = new Set(active.map((t) => t.path));
  const checked = new Set(repo.worktrees.map((t) => t.branch));
  const local = new Set(
    repo.branches.filter((b) => !b.remote).map((b) => b.name),
  );
  const choices: BranchChoice[] = [];
  for (const tree of repo.worktrees) {
    if (tree.bare || tree.prunable || open.has(tree.path)) continue;
    const name = treeKey(tree);
    choices.push({ tree, head: tree.head, ref: name, name, remote: false });
  }
  for (const { name: ref, head, remote } of repo.branches) {
    const name = remote ? ref.slice(ref.indexOf("/") + 1) : ref;
    if (
      !name ||
      checked.has(name) ||
      (remote && (!ref.includes("/") || local.has(name)))
    )
      continue;
    choices.push({ ref, name, head, remote });
  }
  return choices;
}

export function workspaceName(text: string, names: string[]) {
  const label = text.trim().split("\n")[0].trim().slice(0, 64);
  if (!label) throw Error("No workspace name returned");
  const taken = new Set(names.map((s) => s.toLowerCase()));
  let title = label;
  for (let i = 2; taken.has(title.toLowerCase()); i++) title = label + " " + i;
  return title;
}
