import { useEffect, useRef, useState } from "react";
import { git, type Repo, type Tree } from "./native";

export type PullRequest = {
  number: number;
  title: string;
  headRefName: string;
  baseRefName: string;
  isDraft: boolean;
  isCrossRepository: boolean;
  state?: string;
  headRefOid?: string;
  mergeable?: string;
  mergeStateStatus?: string;
};

export const primary = (r: Repo) =>
  r.defaultBranch ||
  r.branches.find((b) => !b.remote && ["main", "master"].includes(b.name))
    ?.name ||
  r.worktrees[0]?.branch ||
  "";

export const mergedKey = (r: Repo) =>
  "merged." + JSON.stringify([r.root, r.branch]);

export function publishedBranch(r: Repo) {
  return r.upstream.startsWith(r.remote + "/")
    ? r.upstream.slice(r.remote.length + 1)
    : r.branch;
}

export function branchStatus(r: Repo, pulls: PullRequest[] | null | undefined) {
  const base = primary(r);
  const related = pulls?.filter(
    (p) =>
      !p.isCrossRepository &&
      p.headRefName === publishedBranch(r) &&
      p.baseRefName === base,
  );
  const pr = related?.find((p) => !p.state || p.state === "OPEN");
  const merged =
    !!r.head &&
    r.branch !== base &&
    (localStorage.getItem(mergedKey(r)) === r.head ||
      (!pr &&
        related?.some((p) => p.state === "MERGED" && p.headRefOid === r.head)));
  function describe() {
    if (r.changes.some((c) => c.conflict)) return "Conflict";
    if (r.operation) return "In progress";
    if (r.changes.length) return "Uncommitted";
    if (!r.branch) return "Detached";
    if (!r.head || !r.remote) return "Local only";
    if (merged) return "Merged";
    if (r.behind) return r.ahead ? "Diverged" : "Update available";
    if (r.ahead || !r.upstream) return "Ready to push";
    if (r.branch === base) return "Up to date";
    if (!pulls) return "Published";
    if (!pr) return "Create PR";
    if (pr.mergeable === "CONFLICTING") return "Conflict";
    if (pr.isDraft) return "Draft PR";
    if (pr.mergeStateStatus && pr.mergeStateStatus !== "CLEAN")
      return "Review PR";
    return "Ready to merge";
  }
  return { label: describe(), pr, merged };
}

export function useGitStatus(
  repo: Repo,
  visible: Tree[],
  refresh: () => void,
  updateMain: (tree: Tree, remote: string) => Promise<void>,
) {
  const [others, setOthers] = useState<Record<string, Repo>>({});
  const [pulls, setPulls] = useState<PullRequest[] | null>();
  const [offline, setOffline] = useState(false);
  const fetching = useRef(false);
  const pending = useRef(false);
  const latest = useRef({ repo, updateMain, refresh });
  latest.current = { repo, updateMain, refresh };
  const last = useRef(0);
  const { root, remote } = repo;
  const paths = JSON.stringify(
    visible.map((t) => t.path).filter((path) => path !== root),
  );
  useEffect(() => {
    let live = true;
    const queue: string[] = JSON.parse(paths);
    async function worker() {
      while (live && queue.length) {
        const path = queue.shift()!;
        const r = await git<Repo>(path, "status").catch(() => undefined);
        if (live && r) setOthers((old) => ({ ...old, [path]: r }));
      }
    }
    void worker();
    void worker();
    if (remote)
      git<PullRequest[]>(root, "prList", { overview: true, remote }).then(
        (rows) => {
          if (live) setPulls(rows);
        },
        () => {
          if (live) setPulls(null);
        },
      );
    else setPulls(undefined);
    return () => {
      live = false;
    };
  }, [repo, paths]);
  async function fetchNow() {
    if (!remote) return;
    if (fetching.current) {
      pending.current = true;
      return;
    }
    fetching.current = true;
    last.current = Date.now();
    try {
      await git(root, "autoFetch", { remote });
      setOffline(false);
      const main = latest.current.repo.worktrees[0];
      if (
        main?.branch &&
        !main.bare &&
        !main.prunable &&
        main.branch === primary(latest.current.repo)
      )
        await latest.current.updateMain(main, remote);
    } catch {
      setOffline(true);
    } finally {
      fetching.current = false;
      latest.current.refresh();
      if (pending.current) {
        pending.current = false;
        void fetchNow();
      }
    }
  }
  useEffect(() => {
    if (!remote) return;
    const check = () => {
      if (!document.hidden && Date.now() - last.current >= 60000)
        void fetchNow();
    };
    check();
    const timer = setInterval(check, 60000);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [root, remote]);
  return {
    pulls,
    offline,
    fetchNow,
    status: (t: Tree) => {
      const r = t.path === root ? repo : others[t.path];
      if (!r || r.branch !== t.branch) return "Checking";
      const label = branchStatus(r, pulls).label;
      return offline && label === "Up to date" ? "Offline" : label;
    },
  };
}
