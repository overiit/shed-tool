import {
  visible as publicItem,
  proposed,
  dismissed,
  conceptSlot,
  inPool,
} from "./investigation";
import { lanes, type Entry, type Project, type Message } from "./state";
import type { Attachment } from "./media";
import { MAX_EVENT, MAX_FILE } from "../sync/protocol";

const words = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
export const titleKey = (s: string) =>
  words(s).join(" ") || s.trim().toLowerCase();
export function likelyMatch(left: string, right: string) {
  if (titleKey(left) === titleKey(right)) return true;
  const terms = (s: string) =>
    new Set(
      words(s).filter(
        (w) =>
          !/^(the|a|an|in|to|on|for|and|with|or|of|add|make|fix|improve|show)$/.test(
            w,
          ),
      ),
    );
  const a = terms(left),
    b = terms(right);
  const overlap = [...a].filter((word) => b.has(word)).length;
  return overlap >= 2 && (2 * overlap) / (a.size + b.size) >= 0.64;
}
export function usable(project: Project, row: Entry) {
  return (
    !row.deleted &&
    row.sharedProject === project.config?.projectId &&
    publicItem(row) &&
    row.attachments.every(publicItem) &&
    !project.chats.some(
      (c) =>
        (c.id === row.thread || c.id === row.investigation) && !publicItem(c),
    )
  );
}
export function linked(project: Project) {
  const claimed = new Set(
    project.entries.flatMap((task) =>
      task.type === "task" && !inPool(task) && usable(project, task)
        ? (task.ideaIds ?? [])
        : [],
    ),
  );
  return new Set(
    project.entries
      .filter(
        (row) => inPool(row) && claimed.has(row.id) && usable(project, row),
      )
      .map((row) => row.id),
  );
}
export function competing(project: Project, row: Entry) {
  if (inPool(row) || row.type !== "task") return [];
  const related = new Set([row.id, ...(row.ideaIds ?? [])]);
  return project.entries.filter(
    (task) =>
      task.type === "task" &&
      task.id !== row.id &&
      !inPool(task) &&
      usable(project, task) &&
      (related.has(task.id) || task.ideaIds?.some((id) => related.has(id))),
  );
}
export function openTask(row: Entry) {
  return row.type === "task" && !inPool(row) && row.stage !== "Done";
}
export function available(project: Project) {
  const covered = linked(project);
  return project.entries.filter(
    (row) =>
      row.type === "task" &&
      usable(project, row) &&
      (!inPool(row) || (row.stage === proposed && !covered.has(row.id))),
  );
}
export function duplicate(project: Project, row: Entry) {
  return available(project).find(
    (task) =>
      task.id !== row.id &&
      openTask(task) &&
      titleKey(row.title) === titleKey(task.title),
  );
}
export type Evidence = {
  id: string;
  label: string;
  description: string;
  item?: Attachment;
  doc?: Entry;
};
export function photoEvidence(project: Project): Evidence[] {
  type Point = { x: number; y: number; name: string; image: number };
  const messages = project.messages.filter(
    (m) =>
      m.sharedProject === project.config?.projectId &&
      publicItem(m) &&
      m.attachments.every(publicItem) &&
      project.chats.some((c) => c.id === m.thread && publicItem(c)),
  );
  return messages.flatMap<Evidence>((m) => {
    const pin = (m as Message & { pin?: Point }).pin;
    if (m.role === "comment" && pin && m.parent) {
      const parent = messages.find(
        (x) => x.thread === m.thread && x.id === m.parent,
      );
      if (!parent) return [];
      const image = parent.attachments.find(
        (a, index) =>
          (("senderKey" in parent && parent.senderKey
            ? ((a as { originalSlot?: number }).originalSlot ??
              (a as { sharedIndex?: number }).sharedIndex)
            : undefined) ?? index) === pin.image && a.name === pin.name,
      );
      if (
        !image ||
        ![pin.x, pin.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
      )
        return [];
      const label =
        Math.round(pin.x * 100) + "%, " + Math.round(pin.y * 100) + "%";
      return [
        {
          id: "pin/" + m.id,
          label: image.name + " / " + label,
          description: m.text,
          item: { ...image, mark: { x: pin.x, y: pin.y, label, note: m.text } },
        },
      ];
    }
    return m.attachments.flatMap((item, i) =>
      item.mark?.x != null && item.mark.note
        ? [
            {
              id: "mark/" + m.id + "/" + i,
              label: item.name + " / " + item.mark.label,
              description: item.mark.note,
              item,
            },
          ]
        : [],
    );
  });
}
export function assemble(
  target: Entry,
  ideas: Entry[],
  evidence: Evidence[],
  title: string,
  keep = false,
) {
  const sources = ideas.filter(
    (i) => i.id !== target.id && !target.ideaIds?.includes(i.id),
  );
  const evidenceIds = new Set([
    ...(target.evidenceIds ?? []),
    ...sources.flatMap((e) => e.evidenceIds ?? []),
  ]);
  const fresh = evidence.filter((e) => {
    if (evidenceIds.has(e.id)) return false;
    evidenceIds.add(e.id);
    return true;
  });
  const attachments = target.attachments.slice();
  const add = (a: Attachment) => {
    if (
      !attachments.some(
        (b) =>
          a === b ||
          ((a.file ? a.file === b.file : a.url && a.url === b.url) &&
            a.name === b.name &&
            JSON.stringify(a.mark) === JSON.stringify(b.mark)),
      )
    )
      attachments.push(a);
  };
  for (const row of sources) row.attachments.forEach(add);
  for (const e of fresh) if (e.item) add(e.item);
  const body = [
    target.body,
    ...sources.map((e) => "## " + e.title + "\n\n" + e.body),
    ...fresh.map((e) => e.label + (e.doc ? "" : "\n" + e.description)),
  ]
    .filter(Boolean)
    .join("\n\n");
  const ideaIds = [
    ...new Set([...(target.ideaIds ?? []), ...sources.map((e) => e.id)]),
  ];
  if (
    ideaIds.length > 128 ||
    evidenceIds.size > 128 ||
    attachments.length > 128 ||
    attachments.some((a) => (a.file?.size ?? 0) > MAX_FILE)
  )
    throw Error(
      "Too many sources, too many files or a file over 64 MB. Select fewer items.",
    );
  if (
    new Blob([
      JSON.stringify([
        title,
        body,
        ideaIds,
        [...evidenceIds],
        attachments.map((a) => [a.name, a.source, a.mark]),
      ]),
    ]).size >
    MAX_EVENT - 65536
  )
    throw Error("Too much content. Select fewer items.");
  return {
    ...target,
    title,
    body,
    attachments,
    ideaIds,
    evidenceIds: [...evidenceIds],
    stage: !keep && inPool(target) ? lanes[0] : target.stage,
  };
}

export function ideaOption(row: Entry) {
  return {
    row,
    title: row.title,
    body: row.body,
    revision: row.revision,
    updated: row.updated,
    project: row.sharedProject,
    images: row.attachments
      .filter(visualFile)
      .map(({ name, file, url }) => ({ name, file, url })),
  };
}
function visualFile(item: Attachment): item is Attachment & { file: File } {
  return (
    !!item.file &&
    publicItem(item) &&
    !item.folder &&
    !item.prompt &&
    !item.task &&
    /\.(png|jpe?g|webp|gif|avif)$/i.test(item.name) &&
    (!item.file.type ||
      /^image\/(png|jpeg|webp|gif|avif)$/i.test(item.file.type))
  );
}
type Option = ReturnType<typeof ideaOption>;
export function currentOption(p: Project, option: Option) {
  const { row } = option;
  return (
    row.stage === proposed &&
    row.title === option.title &&
    row.body === option.body &&
    option.project === row.sharedProject &&
    option.revision === row.revision &&
    option.updated === row.updated &&
    available(p).includes(row) &&
    option.images.every(({ name, file, url }) =>
      row.attachments.some(
        (item) =>
          item.name === name &&
          item.file === file &&
          item.url === url &&
          visualFile(item),
      ),
    )
  );
}
export type IdeaDraft = { text: string; image?: File; valid: () => boolean };
export function ideaDraft(
  p: Project,
  option: Option,
  selected?: Attachment,
): IdeaDraft | undefined {
  const image = selected?.file;
  const valid = () =>
    currentOption(p, option) &&
    (!selected ||
      option.images.some((item) => item === selected && item.file === image));
  if (!valid()) return;
  return {
    text: option.title + "\n\n" + option.body,
    image:
      image && selected
        ? new File(
            // Bun can retain the original filename for a single File part.
            [image, ""],
            "reference." + selected.name.split(".").at(-1)?.toLowerCase(),
            { type: image.type },
          )
        : undefined,
    valid,
  };
}

export function dismissedIdeas(project: Project) {
  const covered = linked(project);
  return project.entries
    .filter(
      (row) =>
        row.type === "task" &&
        row.stage === dismissed &&
        !covered.has(row.id) &&
        usable(project, row),
    )
    .sort((a, b) => b.updated - a.updated)
    .map((row) => {
      const key = "dismissed/" + row.id + "/" + (row.revision || row.updated);
      const text =
        "Dismissed suggestion: " +
        row.title +
        (row.dismissalReason ? "\nReason: " + row.dismissalReason : "");
      const images = row.attachments
        .filter((item) => conceptSlot(item.name) && visualFile(item))
        .map((item, i) => ({
          key: key + "/" + i,
          item: { name: item.name, file: item.file, url: item.url },
          label: row.title,
        }));
      return { row, key, text, images };
    });
}
