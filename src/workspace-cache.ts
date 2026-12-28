import type { Repo, Tree } from "./native";

type Snapshot = {
  repo: Repo;
  files?: string[];
  stamp?: string;
};

export class WorkspaceCache {
  private entries = new Map<string, Snapshot>();

  remember(repo: Repo) {
    const old = this.entries.get(repo.root);
    this.entries.delete(repo.root);
    this.entries.set(repo.root, { ...old, repo });
    if (this.entries.size > 10)
      this.entries.delete(this.entries.keys().next().value!);
  }

  preview(project: Repo, tree: Tree): Repo {
    const cached = this.entries.get(tree.path)?.repo;
    const shared = { worktrees: project.worktrees, branches: project.branches };
    if (cached && cached.branch === tree.branch && cached.head === tree.head)
      return { ...cached, ...shared };
    return {
      ...shared,
      root: tree.path,
      branch: tree.branch,
      head: tree.head,
      upstream: "",
      remote: "",
      ahead: 0,
      behind: 0,
      changes: [],
      operation: null,
      checkpoints: [],
      stashes: [],
    };
  }

  forget(root: string) {
    this.entries.delete(root);
  }

  index(root: string) {
    return this.entries.get(root);
  }

  indexed(root: string, files: string[], stamp: string) {
    const entry = this.entries.get(root);
    if (entry) Object.assign(entry, { files, stamp });
  }
}
