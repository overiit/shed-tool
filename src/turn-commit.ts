import { git, type Repo } from "./native";
import { kind } from "./media";
import type { Message } from "./state";

const privateOrGenerated =
  /(^|\/)(\.env(\..*)?|id_(rsa|ed25519)|credentials.*|.*\.(pem|pfx|p12|key|exe|dll|zip|fbx|blend|psd|tga|tiff?|p8|keystore|jks))$/i;

export async function finishTurn(
  before: Repo,
  m: Message,
  signal: AbortSignal,
) {
  const marker = m.text.trimEnd().match(/(?:^|\n)SHED_COMMIT:[ \t]*(.+)$/);
  if (marker) m.text = m.text.slice(0, marker.index).trimEnd();
  try {
    const after = await git<Repo>(before.root, "status");
    if (signal.aborted) return;
    if (before.branch !== after.branch)
      throw Error("The agent switched branches.");
    if (before.head !== after.head && after.head) {
      m.gitEvent = {
        label: "New commit on " + after.branch,
        commit: after.head,
      };
      return;
    }
    const dirty = new Set(
      before.changes.flatMap((c) => [c.path, c.oldPath].filter(Boolean)),
    );
    const eligible = after.changes.filter((c) =>
      [c.path, c.oldPath].every(
        (path) =>
          !path ||
          (!dirty.has(path) &&
            !privateOrGenerated.test(path) &&
            kind({ name: path, url: "" }) === "File"),
      ),
    );
    if (!marker) {
      if (eligible.length)
        m.gitEvent = {
          label:
            "Changes left for review. The agent did not select files to commit.",
        };
      return;
    }
    const { message, paths } = JSON.parse(marker[1]);
    if (
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 120 ||
      /[\r\n]/.test(message) ||
      !Array.isArray(paths)
    )
      throw Error("Check the proposed commit message and files.");
    const selected = eligible
      .filter((c) => paths.includes(c.path))
      .map((c) => c.path);
    if (!selected.length)
      throw Error(
        "No eligible files. Review existing edits and assets in Changes.",
      );
    const { head } = await git(before.root, "commitTurn", {
      branch: before.branch,
      head: before.head,
      message,
      paths: selected,
    });
    m.gitEvent = { label: "Committed " + message, commit: head };
  } catch (e) {
    m.gitEvent = { label: "Could not save a commit. " + String(e) };
  }
}
