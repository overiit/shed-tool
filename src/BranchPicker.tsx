import { useState } from "react";
import {
  Cloud,
  FolderOpen,
  GitBranch,
  GitBranchPlus,
  Search,
} from "lucide-react";
import { Pop } from "./controls";
import { searchText } from "./search";
import type { BranchChoice } from "./workspace-branches";

export function BranchPicker({
  choices,
  pick,
  busy,
}: {
  choices: BranchChoice[];
  pick: (item: BranchChoice) => void;
  busy: string;
}) {
  const [query, filter] = useState("");
  const [limit, show] = useState(40);
  function search(text: string) {
    filter(text);
    show(40);
  }
  const matches = query.trim()
    ? choices.filter(({ ref, tree, head }) =>
        searchText([ref, tree?.path, head].join(" "), query, {
          branch: ref,
          path: tree?.path,
        }),
      )
    : choices;
  return (
    <Pop
      title="Add workspace from branch"
      label={<GitBranchPlus />}
      cls="addBranch"
      onDismiss={() => search("")}
    >
      {(close) => (
        <div
          className="branchPicker"
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
            const items = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>(
                "button:enabled",
              ),
            );
            const i = items.findIndex((b) => b === e.target);
            if (e.key === "Enter") {
              if (i < 0) {
                e.preventDefault();
                items[0]?.click();
              }
              return;
            }
            e.preventDefault();
            if (e.key === "ArrowDown") items[i + 1]?.focus();
            else if (i > 0) items[i - 1]?.focus();
            else e.currentTarget.querySelector("input")?.focus();
          }}
        >
          <strong>Add workspace from branch</strong>
          <div className="row modelSearch">
            <Search />
            <input
              aria-label="Find a branch"
              placeholder="Search branches or folders"
              spellCheck={false}
              autoComplete="off"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="branchChoices" key={query}>
            {matches.slice(0, limit).map((item) => {
              const { ref, tree, remote, head } = item;
              const Icon = tree ? FolderOpen : remote ? Cloud : GitBranch;
              return (
                <button
                  key={tree?.path || (remote ? "remote:" : "local:") + ref}
                  disabled={!!busy}
                  title={tree?.path || ref}
                  onClick={() => {
                    close();
                    pick(item);
                  }}
                >
                  <Icon />
                  <span>
                    <b>{ref}</b>
                    <small>
                      {tree?.path ||
                        (remote
                          ? "Track remote branch"
                          : "Create local checkout")}
                    </small>
                  </span>
                  <code>{head.slice(0, 7)}</code>
                </button>
              );
            })}
            {matches.length > limit && (
              <button onClick={() => show(limit + 40)}>Show more</button>
            )}
            {!matches.length && (
              <p>
                {query
                  ? "No matching branches."
                  : "All known branches are already open."}
              </p>
            )}
          </div>
          <small>
            {busy
              ? "Opening " + busy
              : "Existing folders are reused. Fetch to see new remote branches."}
          </small>
        </div>
      )}
    </Pop>
  );
}
