import { isId, isText, MAX_EVENT, MAX_FILE } from "../sync/protocol";
import { asset, readAttachment } from "./native";
import type { Attachment } from "./media";
import { lanes, type Entry } from "./state";

const unsafeContent =
  /-----BEGIN [\w ]*PRIVATE KEY-----|(?:password|passwd|db_pass|secret|token|passphrase|api[ _-]?key|authorization|access[ _-]?key)["']?\s*[:=]|bearer\s+\S+|:\/\/[^/\s]+@|(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[baprs]-)[\w.-]{10,}|(?:\b[A-Za-z]:[\\/]|\/(?:home|Users)\/)|SHED_(?:ACTION|CONTROLS):/i;
const unsafeName =
  /(?:^|[\\/])(?:\.env(?:\..*)?|\.git|\.ssh|\.aws|credentials(?:\..*)?|auth\.json|thread\.md|run-report-.*\.txt|id_(?:rsa|ed25519)|.*\.(?:pem|key|pfx|bat|cmd|sh|exe|ps1))$/i;
export type Candidate = {
  id: string;
  type: "task" | "doc";
  title: string;
  body: string;
  stage?: string;
  attachments: Attachment[];
};
export function imported(
  target: { entries: Entry[]; entryHeads?: Record<string, string> },
  id: string,
) {
  return (
    !!target.entryHeads?.["id:" + id] ||
    target.entries.some((existing) => existing.id === id)
  );
}
async function snapshot(item: Attachment, roots: string[]) {
  if (
    ("privateChat" in item && item.privateChat) ||
    item.folder ||
    item.task ||
    item.prompt ||
    !isText(item.name, 1024) ||
    /[\\/:]/.test(item.name) ||
    unsafeName.test(item.name) ||
    unsafeContent.test(item.name) ||
    unsafeContent.test(JSON.stringify(item.mark) || "")
  )
    return;
  let file = item.file;
  if (!file) {
    const source = item.source;
    if (
      !source ||
      /^(?:[\\/]|[a-z]:)|(?:^|\/)\.{1,2}(?:$|\/)|\\|(?:^|\/)\./i.test(source) ||
      !roots.some((root) => asset(root, source).url === item.url)
    )
      return;
    const bytes = await readAttachment(item);
    file = new File([bytes], item.name, { type: bytes.type });
  }
  if (file.size > MAX_FILE) return;
  const sample = await file.slice(0, MAX_EVENT).text();
  if (
    unsafeContent.test(sample) ||
    (file.size > MAX_EVENT && !sample.includes("\0"))
  )
    return;
  return { name: item.name, file, mark: item.mark, url: "" };
}
export async function candidate(
  row: Entry,
  roots: string[],
): Promise<Candidate | undefined> {
  if (
    (row.type !== "task" && row.type !== "doc") ||
    row.deleted ||
    row.sharedProject ||
    row.thread ||
    row.pendingEvent ||
    row.awaitingEcho ||
    ("incoming" in row && row.incoming) ||
    ("privateChat" in row && row.privateChat) ||
    (row.stage && !lanes.includes(row.stage)) ||
    !isId(row.id) ||
    !row.title.trim() ||
    unsafeContent.test(row.title + "\n" + row.body) ||
    row.attachments.length > 128
  )
    return;
  if (
    new Blob([
      JSON.stringify([
        row.title,
        row.body,
        row.attachments.map(({ name, mark }) => ({ name, mark })),
      ]),
    ]).size >
    MAX_EVENT - 65536
  )
    return;
  const attachments: Attachment[] = [];
  for (const item of row.attachments) {
    const file = await snapshot(item, roots).catch(() => undefined);
    if (!file) return;
    attachments.push(file);
  }
  const { id, title, body, type, stage } = row;
  return { id, title, body, type, stage, attachments };
}
