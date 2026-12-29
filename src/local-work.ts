import { isId, isText, MAX_EVENT, MAX_FILE } from "../sync/protocol";
import { asset, call, readAttachment } from "./native";
import type { Attachment } from "./media";
import { lanes, type Entry } from "./state";

const unsafeContent =
  /-----BEGIN [\w ]*PRIVATE KEY-----|(?:password|passwd|db_pass|secret|(?:access|refresh|auth|api|github)[ _-]?token|passphrase|api[ _-]?key|authorization|access[ _-]?key)["']?\s*[:=]|token["']?\s*=|token["']?\s*:\s*["']?[\w.-]{12,}|bearer\s+\S+|:\/\/[^/\s]+@|\b(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[baprs]-)[\w.-]{10,}|(?:(?:^|[\s"'(=])(?:[A-Za-z]:[\\/]|\/(?:home|Users)\/))|SHED_(?:ACTION|CONTROLS):/i;
const unsafeName =
  /(?:^|[\\/])(?:\.env(?:\..*)?|\.git|\.ssh|\.aws|credentials(?:\..*)?|auth\.json|thread\.md|run-report-.*\.txt|id_(?:rsa|ed25519)|.*\.(?:pem|key|pfx|p12|keystore|jks|bat|cmd|sh|exe|ps1))$/i;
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
function sourceRoot(item: Attachment, roots: string[]) {
  const source = item.source;
  if (
    !source ||
    /^(?:[\\/]|[a-z]:)|(?:^|\/)\.|[\\:]/i.test(source) ||
    source.split("/").pop() !== item.name
  )
    return;
  return roots.find((root) => asset(root, source).url === item.url);
}

function blockedFile(item: Attachment, roots: string[]) {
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
    return "Private or unsupported attachment";
  if (item.file ? item.file.size > MAX_FILE : !sourceRoot(item, roots))
    return "Oversized or unavailable file";
}

async function safeFile(file: Blob) {
  if (file.size > MAX_FILE) return false;
  const step = 256 * 1024;
  const decoder = new TextDecoder();
  let end = "";
  for (let offset = 0; offset < file.size; offset += step) {
    const data = await file.slice(offset, offset + step).arrayBuffer();
    const sample =
      end +
      decoder
        .decode(data, { stream: offset + step < file.size })
        .replaceAll("\0", "");
    if (unsafeContent.test(sample)) return false;
    end = sample.slice(-1024);
  }
  return true;
}

async function snapshot(item: Attachment, roots: string[]) {
  let file = item.file;
  if (!file) {
    const root = sourceRoot(item, roots);
    if (!root) return;
    const version = async () =>
      (
        await call<(string | null)[]>("assets", root, "versions", {
          paths: [item.source],
        })
      )[0];
    const before = await version();
    if (!before || parseInt(before.split("-")[1], 16) > MAX_FILE) return;
    const bytes = await readAttachment(item);
    if (before !== (await version())) return;
    file = new File([bytes], item.name, { type: bytes.type });
  }
  if (!(await safeFile(file))) return;
  return { name: item.name, file, mark: item.mark, url: "" };
}
export function blocked(row: Entry, roots: string[]) {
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
    !row.title.trim()
  )
    return "Linked, private or unsupported item";
  if (unsafeContent.test(row.title + "\n" + row.body))
    return "Possible credential, local path or command";
  if (row.attachments.length > 128) return "Too many files";
  for (const item of row.attachments) {
    const reason = blockedFile(item, roots);
    if (reason) return reason;
  }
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
    return "Text exceeds team limits";
}

export function safeTitle(row: Entry) {
  return unsafeContent.test(row.title) ? "Hidden title" : row.title;
}

export async function candidate(
  row: Entry,
  roots: string[],
): Promise<Candidate | undefined> {
  if ((row.type !== "task" && row.type !== "doc") || blocked(row, roots))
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
