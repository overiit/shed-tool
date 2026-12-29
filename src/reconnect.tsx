import {
  HttpError,
  endpoint,
  projectUrl,
  queueIdentity,
  sameLink,
  type Config,
} from "../sync/client";
import { chooseAction, confirmAction } from "./confirm";
import { accepts, checkRemote } from "./checkout-scan";
import {
  matchingAccounts,
  updateAccount,
  type Connections,
} from "./account-update";
import { projectName } from "./projects";
import type { Workspace } from "./session";
import { uuid } from "./state";

export async function connectProject(
  ws: Workspace,
  next: Config,
  intent: "open" | "link" | "settings",
  name: string,
  connections?: Connections,
) {
  const prior = ws.p.config && { ...ws.p.config };
  const last = prior || (ws.p.previousLink && { ...ws.p.previousLink });
  if (last?.projectId && last.projectId === next.projectId) {
    const root = projectUrl(last.url, "");
    const scoped = root + "/p/" + last.projectId;
    if (
      [last.url, next.url].every((url) =>
        [root, scoped].includes(endpoint(url)),
      )
    )
      next = { ...next, url: last.url };
  }
  if ((last && !sameLink(last, next)) || (intent === "open" && !last))
    throw Error("Choose the original server and project to reconnect.");

  const queueId = prior ? await queueIdentity(prior) : last?.queueId;
  const changing = !!last && prior?.key !== next.key;
  const candidates =
    changing && intent === "open" && prior && connections
      ? await matchingAccounts(prior, connections)
      : [];
  const selected = new Set<string>();
  let keep = intent === "open" && !changing;
  if (changing) {
    const offerCurrent = intent === "open" && !!prior;
    const message =
      (prior
        ? "This project is signed in as " +
          prior.nickname +
          (intent === "settings"
            ? ". Use the new key for "
            : ". The server has a different key for ")
        : "Reconnect this project as ") +
      next.nickname +
      " on " +
      projectUrl(next.url, "") +
      (prior && intent !== "settings" ? "." : "?") +
      "\n\n" +
      (queueId && last.deviceId
        ? "Switching sends pending changes and attachments under the new key. Use a key issued to you."
        : "This older profile lacks queue information. Previously queued uploads may not be recovered automatically.") +
      (candidates.length
        ? ""
        : " Other projects keep their sign-in. Switching turns off live sharing of drafts, cursors and file names.");
    const decision = await chooseAction(
      offerCurrent ? "Choose a sign-in for " + name : "Reconnect " + name + "?",
      candidates.length ? (
        <>
          <p className="prose">{message}</p>
          <strong>Also use this sign-in for</strong>
          {candidates.map(({ ref, workspace }) => (
            <label className="row" key={ref.id}>
              <input
                type="checkbox"
                onChange={(event) => {
                  if (event.target.checked) selected.add(ref.id);
                  else selected.delete(ref.id);
                }}
              />
              <span className="grow">
                <strong>{projectName(ref)}</strong>
                <small>{ref.path}</small>
              </span>
              <small>{workspace ? "Sync now" : "Sync on open"}</small>
            </label>
          ))}
          <small>
            Switching turns off live sharing of drafts, cursors and file names.
            Keeping your sign-ins changes nothing.
          </small>
        </>
      ) : (
        message
      ),
      offerCurrent ? "Use server sign-in" : "Continue",
      offerCurrent
        ? candidates.length
          ? "Keep current sign-ins"
          : "Keep project sign-in"
        : undefined,
    );
    if (decision === "cancel")
      throw new DOMException("Connection unchanged.", "AbortError");
    keep = decision === "alternative";
  }
  if (ws.connecting && (!keep || ws.verifying)) await ws.connectionSettled;
  const current = ws.p.config;
  const latest = current || ws.p.previousLink;
  if (
    prior?.key !== current?.key ||
    !!last !== !!latest ||
    (last &&
      latest &&
      (!sameLink(last, latest) ||
        (last.serverId && last.serverId !== latest.serverId) ||
        prior?.nickname !== current?.nickname ||
        (last.deviceId && last.deviceId !== latest.deviceId) ||
        (queueId && latest.queueId && queueId !== latest.queueId)))
  )
    throw Error("The project connection changed. Open Server projects again.");
  if (keep && current) {
    if (!ws.client && !ws.connecting)
      ws.connect(current).catch((e) => ws.notify("Sync: " + e));
    return;
  }
  const config = {
    ...(!changing ? current : undefined),
    ...next,
    serverId: latest?.serverId || next.serverId,
    deviceId: latest?.deviceId || uuid(),
    queueId: latest?.queueId || queueId,
  };
  if (changing) {
    config.shareTyping = next.shareTyping ?? false;
    config.shareCursor = next.shareCursor ?? false;
    config.shareFilenames = next.shareFilenames ?? false;
  }
  if (current) current.queueId = queueId;
  try {
    await ws.connect(
      config,
      !prior || changing,
      changing && intent === "open"
        ? {
            beforeSync: async ({ project }) => {
              const remote = await checkRemote(ws.key, true);
              if (accepts(remote, project.repo)) return;
              if (remote.problem && !remote.choices)
                throw Error("Sign-in unchanged. " + remote.problem);
              if (
                !(await confirmAction(
                  "The Git address for " +
                    ws.key +
                    " does not match " +
                    project.name +
                    " on " +
                    projectUrl(config.url, "") +
                    ". Reconnect anyway and send pending changes to that project?",
                ))
              )
                throw new DOMException("Connection unchanged.", "AbortError");
            },
          }
        : undefined,
    );
  } catch (e) {
    if (
      changing &&
      ws.p.config === current &&
      (e instanceof TypeError ||
        (e instanceof DOMException && e.name === "TimeoutError"))
    )
      throw Error(
        "Sign-in unchanged. Connect to the server to verify your new key, then try again. Pending changes stay on this device.",
      );
    if (changing && ws.p.config === current && e instanceof HttpError)
      throw Error(
        "Sign-in unchanged. Pending changes stay on this device. " + e.message,
      );
    throw e;
  }
  if (ws.p.config?.key !== next.key)
    throw Error("The project connection changed. Open Server projects again.");
  if (connections && selected.size) {
    if (!ws.session)
      throw Error("The connection closed. Other projects were not changed.");
    const expected = { ...ws.session };
    try {
      await ws.flush(true);
    } catch {
      throw Error(
        name +
          " switched and can sync, but the sign-in was not saved. Check free space and save before closing Shed. Other projects were not changed.",
      );
    }
    const issues = [];
    for (const candidate of candidates) {
      if (!selected.has(candidate.ref.id)) continue;
      try {
        const saved = await updateAccount(
          candidate,
          connections,
          config,
          expected,
        );
        if (!saved)
          issues.push(
            projectName(candidate.ref) +
              " switched and can sync, but the sign-in was not saved. Check free space and save before closing Shed.",
          );
      } catch (error) {
        const reason =
          error instanceof HttpError && [401, 403].includes(error.code)
            ? "Access denied. Ask for a valid key."
            : error instanceof HttpError && error.code === 409
              ? "Server identity changed. Check the server."
              : "Check the folder and connection in Server projects.";
        issues.push(projectName(candidate.ref) + " skipped. " + reason);
      }
    }
    ws.notify(
      issues.length
        ? issues.join(" ")
        : "Sign-in updated for " + (selected.size + 1) + " projects.",
    );
  }
}
