export const remotePattern =
  /^(?:(?:https:\/\/|ssh:\/\/git@)[a-zA-Z0-9.-]+(?::[0-9]+)?\/|git@[a-zA-Z0-9.-]+:)[a-zA-Z0-9_./-]+$/;

function parseRemote(remote: string) {
  if (!remotePattern.test(remote)) return;
  const match =
    /^(?:(https:\/\/|ssh:\/\/git@)([^/:]+)(?::([0-9]+))?\/|git@([^:]+):)(.+)$/.exec(
      remote,
    );
  if (!match) return;
  const https = match[1] === "https://";
  const host = (match[2] || match[4]).toLowerCase();
  if (
    !host
      .split(".")
      .every((part) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part))
  )
    return;
  const value = Number(match[3] || (https ? 443 : 22));
  if (value < 1 || value > 65535) return;
  const port = value === (https ? 443 : 22) ? "" : ":" + value;
  const path = match[5].replace(/\/+$/, "");
  return { host, https, port, path };
}

export function repositoryId(remote: string) {
  const parts = parseRemote(remote);
  if (!parts) return "";
  const { host, port, https } = parts;
  const path = parts.path.replace(/\.git$/, "");
  if (
    !path ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    return "";
  return (
    (port && !https ? "ssh://" : "") +
    host +
    port +
    "/" +
    (host === "github.com" ? path.toLowerCase() : path)
  );
}

export function repositoryOptions(repo: string) {
  const parts = parseRemote(repo);
  if (!parts || !repositoryId(repo)) return [];
  const { host, port, path, https } = parts;
  const own = { label: https ? "HTTPS" : "SSH", url: repo };
  if (port) return [own];
  const alternate = https
    ? { label: "SSH", url: "git@" + host + ":" + path }
    : { label: "HTTPS", url: "https://" + host + "/" + path };
  return [own, alternate];
}

export function matchingFolders(
  repo: string,
  folders: string[],
  remotes: Record<string, string>,
) {
  const id = repositoryId(repo);
  return id
    ? [...new Set(folders)].filter(
        (path) => path && repositoryId(remotes[path] || "") === id,
      )
    : [];
}
