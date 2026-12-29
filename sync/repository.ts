export const remotePattern =
  /^(https:\/\/[a-zA-Z0-9.-]+(:[0-9]+)?\/|git@[a-zA-Z0-9.-]+:)[a-zA-Z0-9_./-]+$/;

export function repositoryId(remote: string) {
  const match = /^(?:https:\/\/([^/]+)\/|git@([^:]+):)(.+)$/.exec(remote);
  if (!match) return "";
  const host = (match[1] || match[2]).toLowerCase().replace(/:443$/, "");
  const path = match[3].replace(/\/+$/, "").replace(/\.git$/, "");
  if (
    !path ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    return "";
  return host + "/" + (host === "github.com" ? path.toLowerCase() : path);
}
