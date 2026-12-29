import { useEffect, useState } from "react";
import { FolderSymlink, Unlink } from "lucide-react";
import { git } from "./native";
import { confirmAction } from "./confirm";

type Tools = { source: string; linked: boolean };

export function useSharedTools(
  root: string,
  branch: string,
  refresh: boolean,
  fail: (error: unknown) => void,
) {
  const [state, set] = useState<{
    root: string;
    branch: string;
    tools: Tools | null;
  }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    if (root)
      git<Tools | null>(root, "sharedTools")
        .then((tools) => {
          if (active) set({ root, branch, tools });
        })
        .catch((error) => {
          if (active) {
            set({ root, branch, tools: null });
            if (refresh) fail(error);
          }
        });
    return () => {
      active = false;
    };
  }, [root, branch, refresh]);
  const tools =
    state?.root === root && state.branch === branch ? state.tools : undefined;
  const toggle = async () => {
    if (!tools || busy) return;
    if (
      !(await confirmAction(
        (tools.linked
          ? "Disconnect shared tools? The main folder stays intact. Builds here may need it."
          : "Share .context/tools? Only share with trusted workspaces. Both can run and change the same tools. Other folders stay separate.") +
          "\n" +
          tools.source,
      ))
    )
      return;
    setBusy(true);
    try {
      const updated = await git<Tools>(root, "sharedTools", {
        share: !tools.linked,
      });
      set({ root, branch, tools: updated });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return {
    tools,
    panel: tools && (
      <>
        <h4>
          {tools.linked
            ? "Using shared tools"
            : "Tools available from the main checkout"}
        </h4>
        <code style={{ overflowWrap: "anywhere" }}>{tools.source}</code>
        <button className="choice" disabled={busy} onClick={toggle}>
          {tools.linked ? <Unlink /> : <FolderSymlink />}
          {tools.linked ? "Disconnect tools" : "Share tools from main"}
        </button>
      </>
    ),
  };
}
