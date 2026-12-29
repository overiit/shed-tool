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
  const absolute = !!match[4] && match[5].startsWith("/");
  const path = match[5].replace(/\/+$/, "").slice(absolute ? 1 : 0);
  return { host, https, port, path, absolute };
}

export function repositoryId(remote: string) {
  const parts = parseRemote(remote);
  if (!parts) return "";
  const githubSsh =
    !parts.https && parts.host === "ssh.github.com" && parts.port === ":443";
  const { https, absolute } = parts;
  const host = githubSsh ? "github.com" : parts.host;
  const port = githubSsh ? "" : parts.port;
  const path = parts.path.replace(/\.git$/, "");
  if (
    !path ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    return "";
  return (
    (absolute ? "absolute:" : port && !https ? "ssh://" : "") +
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
  if (port || parts.absolute) return [own];
  const alternate = https
    ? { label: "SSH", url: "git@" + host + ":" + path }
    : { label: "HTTPS", url: "https://" + host + "/" + path };
  return [own, alternate];
}

export type CheckoutAddresses = Record<string, string | string[] | null>;

export function matchingFolders(
  repo: string,
  folders: string[],
  remotes: CheckoutAddresses,
) {
  const id = repositoryId(repo);
  return id
    ? [...new Set(folders)].filter((path) => {
        const addresses = remotes[path];
        return (
          path &&
          (Array.isArray(addresses)
            ? addresses.some((url) => repositoryId(url) === id)
            : repositoryId(addresses || "") === id)
        );
      })
    : [];
}
