import {
  HttpError,
  endpoint,
  projectUrl,
  queueIdentity,
  sameLink,
  type Config,
} from "../sync/client";
import { chooseAction } from "./confirm";
import type { Workspace } from "./session";
import { uuid } from "./state";

export async function connectProject(
  ws: Workspace,
  next: Config,
  intent: "open" | "link" | "settings",
  name: string,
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
      " Other projects keep their sign-in.";
    const decision = await chooseAction(
      offerCurrent ? "Choose a sign-in for " + name : "Reconnect " + name + "?",
      message,
      offerCurrent ? "Use server sign-in" : "Continue",
      offerCurrent ? "Keep project sign-in" : undefined,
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
    await ws.connect(config, !prior || changing);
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
    if (
      changing &&
      ws.p.config === current &&
      e instanceof HttpError &&
      (e.code >= 500 || [401, 403, 409].includes(e.code))
    )
      throw Error(
        "Sign-in unchanged. Pending changes stay on this device. " + e.message,
      );
    throw e;
  }
  if (ws.p.config?.key !== next.key)
    throw Error("The project connection changed. Open Server projects again.");
}
