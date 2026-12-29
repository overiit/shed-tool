import {
  SyncClient,
  projectUrl,
  type Config,
  type Session,
} from "../sync/client";
import { accepts, checkRemote } from "./checkout-scan";
import type { ProjectRef } from "./projects";
import type { Workspace } from "./session";
import { savedSignIn, updateSignIn } from "./state";

export type Connections = {
  projects: () => ProjectRef[];
  workspaces: ReadonlyMap<string, Workspace>;
};
type Candidate = {
  ref: ProjectRef;
  workspace?: Workspace;
  original: Config;
};

export async function matchingAccounts(
  prior: Config,
  { projects, workspaces }: Connections,
) {
  const matches: Candidate[] = [];
  if (!prior.serverId || !prior.deviceId || !prior.queueId) return matches;
  const server = projectUrl(prior.url, "");
  const refs = projects().filter(
    (ref) =>
      ref.server === server &&
      ref.projectId &&
      ref.projectId !== prior.projectId,
  );
  for (const ref of refs) {
    if (
      refs.some((other) => other !== ref && other.projectId === ref.projectId)
    )
      continue;
    const workspace = workspaces.get(ref.id);
    if (
      workspace &&
      (workspace.connecting ||
        workspace.jobs.size ||
        workspace.key !== ref.path)
    )
      continue;
    const current = workspace ? workspace.p.config : await savedSignIn(ref.id);
    if (
      !current ||
      current.key !== prior.key ||
      current.nickname !== prior.nickname ||
      current.serverId !== prior.serverId ||
      current.projectId !== ref.projectId ||
      !current.queueId ||
      !current.deviceId ||
      !(
        current.url === server || current.url === server + "/p/" + ref.projectId
      )
    )
      continue;
    matches.push({ ref, workspace, original: { ...current } });
  }
  return matches;
}

export async function updateAccount(
  { ref, workspace, original }: Candidate,
  connections: Connections,
  account: Config,
  expected: Session,
) {
  const next = {
    ...original,
    key: account.key,
    nickname: account.nickname,
    shareTyping: false,
    shareCursor: false,
    shareFilenames: false,
  };
  const verify = (current?: Config) => {
    if (
      !current ||
      connections.workspaces.get(ref.id) !== workspace ||
      !connections
        .projects()
        .some(
          (p) =>
            p.id === ref.id &&
            p.path === ref.path &&
            p.projectId === ref.projectId &&
            p.server === ref.server,
        ) ||
      current.serverId !== original.serverId ||
      current.projectId !== original.projectId ||
      current.url !== original.url ||
      current.key !== original.key ||
      current.nickname !== original.nickname ||
      current.queueId !== original.queueId ||
      current.deviceId !== original.deviceId
    )
      throw Error("The project connection changed.");
    return next;
  };
  const remote = await checkRemote(ref.path, true);
  const checkFolder = (session: Session) => {
    if (!accepts(remote, session.project.repo))
      throw Error("Check this project's Git address.");
  };
  if (!workspace) {
    checkFolder(await new SyncClient(next).checkSignIn(expected));
    await updateSignIn(ref.id, verify);
    return true;
  }
  await workspace.connect(verify(workspace.p.config), true, {
    account: expected,
    beforeSync: async (session) => {
      verify(workspace.p.config);
      checkFolder(session);
    },
  });
  if (workspace.p.config?.key !== next.key) throw Error("Sign-in changed.");
  try {
    await workspace.flush(true);
    return true;
  } catch {
    return false;
  }
}
