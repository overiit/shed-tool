import { useEffect, useState } from "react";
import { Modal } from "./ui";
import { git, type Tree, type Repo } from "./native";
import { flushDrafts, hasEditorDraft } from "./Editor";

export const treeArgs = (tree: Tree) => ({
  name: tree.branch,
  path: tree.path,
  rev: tree.head,
});
export async function removeCheckout(primary: string, tree: Tree) {
  try {
    await git(primary, "removeWorkspace", {
      ...treeArgs(tree),
      confirmed: true,
    });
  } catch (error) {
    const status = await git<Repo>(primary, "status").catch(() => undefined);
    if (
      !status ||
      status.worktrees.some(
        (t) => t.path === tree.path || t.branch === tree.branch,
      ) ||
      !status.branches.some((b) => !b.remote && b.name === tree.branch)
    )
      throw error;
    return (
      "Git unregistered " +
      tree.branch +
      " but reported an error. Check for remaining files in " +
      tree.path +
      ". " +
      String(error)
    );
  }
}
export function CloseWorkspace({
  tree,
  primary,
  active,
  cancel,
  closed,
  review,
  persist,
}: {
  tree: Tree;
  primary: string;
  active: () => boolean;
  cancel: () => void;
  closed: (warning?: string) => void;
  review: () => void;
  persist: () => Promise<unknown>;
}) {
  const [phase, setPhase] = useState<
    "checking" | "ready" | "closing" | "blocked"
  >("checking");
  const [error, fail] = useState("");
  const busy = phase === "closing";
  async function check(confirm: boolean) {
    setPhase(confirm ? "closing" : "checking");
    try {
      if (!tree.branch || !tree.head)
        throw Error(
          "Create a branch with a commit before closing this workspace.",
        );
      if (tree.locked) throw Error("Unlock this workspace before closing it.");
      await flushDrafts();
      if (await hasEditorDraft(tree.path))
        throw Error("Save or discard unsaved editor drafts before closing.");
      if (confirm) await persist();
      if (active())
        throw Error(
          "Finish the agent and close running terminals in this workspace first.",
        );
      if (confirm) closed(await removeCheckout(primary, tree));
      else {
        await git(primary, "checkWorkspace", treeArgs(tree));
        setPhase("ready");
      }
    } catch (reason) {
      fail(String(reason));
      setPhase("blocked");
    }
  }
  useEffect(() => {
    void check(false);
  }, []);
  return (
    <Modal title="Close workspace?" locked={busy} close={cancel}>
      <p>
        Remove this local folder from disk and keep{" "}
        <strong>{tree.branch || tree.head.slice(0, 8)}</strong>, its chat
        history and checkpoints. Reopen it later from Closed workspaces.
      </p>
      <code style={{ overflowWrap: "anywhere", userSelect: "text" }}>
        {tree.path}
      </code>
      {phase === "checking" ? (
        <p role="status">Checking for local changes and ignored files...</p>
      ) : phase === "blocked" ? (
        <div role="alert">
          <strong>Workspace kept open</strong>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {error}
          </p>
          <button onClick={review}>Review changes</button>
        </div>
      ) : (
        <p>Only committed files return when you reopen the branch.</p>
      )}
      <footer className="row">
        <button disabled={busy} autoFocus onClick={cancel}>
          Cancel
        </button>
        <div className="grow" />
        {phase === "blocked" ? (
          <button onClick={() => check(false)}>Check again</button>
        ) : (
          <button
            className="primary"
            disabled={phase !== "ready"}
            onClick={() => check(true)}
          >
            {busy ? "Closing..." : "Close workspace"}
          </button>
        )}
      </footer>
    </Modal>
  );
}
