export type PullSummary = { subjects: string[]; summary: string };

export function pullDraft(
  branch: string,
  workspace?: string,
  details?: PullSummary,
) {
  const subjects = [
    ...new Set(details?.subjects.map((s) => s.trim()).filter(Boolean)),
  ];
  const stem = branch
    .replace(/^(feature|fix|chore|test)\//i, "")
    .replace(/[-_/]+/g, " ")
    .trim();
  const title =
    workspace?.trim() ||
    (subjects.length === 1
      ? subjects[0]
      : stem.charAt(0).toUpperCase() + stem.slice(1));
  const body = [
    subjects.length
      ? "## Changes\n\n" + subjects.map((s) => "- " + s).join("\n")
      : "",
    details?.summary,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { title, body };
}

const ref = (name: string) => name.split("/").map(encodeURIComponent).join("/");
export function githubLinks(project: string, branch: string, source = project) {
  const owner = source === project ? "" : source.split("/")[0] + ":";
  const repo = "https://github.com/" + project;
  const pulls = repo + "/pulls";
  return {
    repo,
    pulls,
    branch: "https://github.com/" + source + "/tree/" + ref(branch),
    commit: (hash: string) => repo + "/commit/" + encodeURIComponent(hash),
    pull: (number?: number) =>
      number
        ? repo + "/pull/" + number
        : pulls + "?" + new URLSearchParams({ q: "is:pr head:" + branch }),
    create: (base: string, title: string, body: string) =>
      repo +
      "/compare/" +
      ref(base) +
      "..." +
      owner +
      ref(branch) +
      "?" +
      new URLSearchParams({ quick_pull: "1", title, body }),
  };
}
