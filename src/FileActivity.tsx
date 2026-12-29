import { useContext } from "react";
import { UsersRound } from "lucide-react";
import { RepoFiles } from "./files";
import { CopyAction } from "./chat-actions";
import type { Repo } from "./native";
import { presencePath, type Presence } from "../sync/protocol";

type Person = Pick<Presence, "nickname" | "branch">;
type Activity = { people: Person[]; local: boolean };
const paths = (x: Repo["changes"][number]) =>
  x.oldPath ? [x.path, x.oldPath] : [x.path];
export function changedPaths(changes: Repo["changes"]) {
  return [...new Set(changes.flatMap(paths).filter(presencePath))];
}
export function indexActivity(peers: Presence[], changes: Repo["changes"]) {
  const index = new Map<string, Activity>();
  if (!peers.length) return index;
  const renames = new Map(
    changes.flatMap((c) =>
      c.oldPath && presencePath(c.path) ? [[c.oldPath, c.path] as const] : [],
    ),
  );
  for (const person of peers) {
    for (const file of new Set(
      person.files?.filter(presencePath).map((f) => renames.get(f) ?? f),
    )) {
      const state = index.get(file) ?? { people: [], local: false };
      state.people.push({ nickname: person.nickname, branch: person.branch });
      index.set(file, state);
    }
  }
  if (index.size)
    for (const path of changedPaths(changes)) {
      const state = index.get(path);
      if (state) state.local = true;
    }
  return index;
}
export function FileActivity({
  path,
  compact = false,
}: {
  path?: string;
  compact?: boolean;
}) {
  const { activity } = useContext(RepoFiles);
  const state = path && activity?.get(path);
  if (!state) return null;
  const { people, local } = state;
  const group = people.map((p) => p.nickname + " on " + p.branch).join(", ");
  const first = people[0];
  const more = people.length - 1;
  if (compact)
    return (
      <b
        className="filePeer"
        data-overlap={local}
        aria-label={"Changes by " + group}
        title={"Changes by " + group}
      >
        <UsersRound />
        <em>
          {first.nickname}
          {more > 0 ? " +" + more : ""}
        </em>
      </b>
    );
  const question =
    "Hi " +
    people.map((p) => p.nickname).join(", ") +
    ", I see changes to " +
    path +
    ". " +
    (local
      ? "I've changed it too. Can we compare before merging?"
      : "Can I work on it now?");
  return (
    <details className="fileNotice" data-overlap={local}>
      <summary>
        <UsersRound />
        <span>
          <strong>{first.nickname}</strong>
          {more > 0 ? " and " + more + " more" : ""}
          {more ? " have" : " has"} changes{" "}
          {more ? (
            "to this file"
          ) : (
            <>
              on <strong>{first.branch}</strong>
            </>
          )}
          {local ? ". You also changed this file." : ""}
        </span>
      </summary>
      {more > 0 && <p>{group}</p>}
      <p>
        {/\.(?:png|jpg|jpeg|webp|psd|blend|fbx|glb|mp4|mov|wav|ogg|mp3|zip)$/i.test(
          path,
        )
          ? "Git usually cannot combine two versions of this file. "
          : ""}
        Check with {more ? "your teammates" : first.nickname} before{" "}
        {local ? "merging" : "editing"}. The file is not locked.
      </p>
      <div className="row">
        <span className="grow">{question}</span>
        <CopyAction label="Copy question for your team" text={question} />
      </div>
    </details>
  );
}
