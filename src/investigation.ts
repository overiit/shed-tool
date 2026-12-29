import { entry, type Entry, type Project } from "./state";
import type { Attachment } from "./media";

export const proposed = "Suggested";
export const dismissed = "Dismissed";
export const inPool = (row: Entry) =>
  row.type === "task" && (row.stage === proposed || row.stage === dismissed);

export function visible(row: object) {
  return !("privateChat" in row && row.privateChat);
}
export function investigationChat(project: Project, id?: string) {
  return project.chats.find(
    (chat) => chat.id === id && chat.investigation && visible(chat),
  );
}
export function transcript(project: Project, item: Entry) {
  const chat = investigationChat(project, item.investigation);
  if (!chat) return [];
  return project.messages.filter(
    (m) =>
      m.thread === chat.id &&
      m.branch === chat.branch &&
      visible(m) &&
      item.sharedProject === m.sharedProject &&
      m.attachments.every(visible),
  );
}

export const conceptMax = 6;
export const proposalMax = 12;
export function requestedLimit(n?: number) {
  return n && Number.isInteger(n) && n >= 1 && n <= conceptMax ? n : 1;
}
export function conceptSlot(name: string) {
  if (typeof name !== "string") return;
  const slot = /^concept-([1-9]\d*)\.(?:png|webp|jpe?g)$/i.exec(name)?.[1];
  return slot && Number(slot) <= conceptMax ? Number(slot) : undefined;
}
export function conceptSlots<T extends { name: string }>(
  files: T[],
  limit: number,
) {
  const slots = new Map<number, T | undefined>();
  for (const file of files) {
    const slot = conceptSlot(file?.name);
    if (slot && slot <= limit)
      slots.set(slot, slots.has(slot) ? undefined : file);
  }
  return slots;
}
export function investigationHistory(project: Project, id: string) {
  const chat = investigationChat(project, id);
  if (!chat) return [];
  return project.messages.filter(
    (m) =>
      m.thread === chat.id &&
      m.branch === chat.branch &&
      m.role !== "comment" &&
      visible(m) &&
      m.attachments.every(visible) &&
      m.sharedProject === project.config?.projectId,
  );
}
export function choices(project: Project, thread: string) {
  if (!investigationChat(project, thread)) return [];
  const used = new Set<File>();
  const options: { item: Attachment; label: string; key: string }[] = [];
  const threads = new Map(
    project.chats
      .filter((c) => c.investigation && visible(c))
      .map((c) => [c.id, c]),
  );
  for (const row of project.messages.slice().reverse()) {
    const origin = threads.get(row.thread);
    if (
      !origin ||
      origin.branch !== row.branch ||
      row.role === "comment" ||
      row.sharedProject !== project.config?.projectId ||
      !visible(row) ||
      !row.attachments.every(visible)
    )
      continue;
    row.attachments.forEach((item, i) => {
      if (
        !item.file ||
        !/\.(?:png|webp|jpe?g|gif)$/i.test(item.name) ||
        used.has(item.file)
      )
        return;
      if (
        row.thread !== thread &&
        (row.role !== "assistant" || !conceptSlot(item.name))
      )
        return;
      used.add(item.file);
      options.push({
        item,
        label: row.thread === thread ? "This investigation" : origin.title,
        key: row.id + "/" + i,
      });
    });
  }
  return options;
}
export function researchRequest(
  question: string,
  concepts: boolean,
  existing: Entry[],
  limit?: number,
) {
  const avoid = existing
    .filter((e) => e.type === "task" && !e.deleted)
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 40)
    .map((e) => e.title.slice(0, 120));
  return [
    "This is a read-only investigation. Inspect this workspace and answer the question with concrete evidence. Work alone without subagents or other providers. Do not modify the project, implement work, publish, run builds or start processes.",
    "Propose several distinct, small improvements when justified. Each should stand on its own. Describe evidence, the change to consider, and a way to test it. If you need clarification, ask instead. Only suggest tasks, never claim implementation.",
    "When comparing requested alternatives, give each a separate proposal with its distinguishing tradeoff and a comparable test. For a screen or interface, reference the relevant supplied screenshot in each alternative using reference, even if it also has a generated image. Do not invent references.",
    'End with one plain line per proposal outside code fences in exactly this format: SHED_IDEA: {"title":"Short title","body":"Evidence, proposal and acceptance check"}',
    "Give at most " +
      proposalMax +
      ' proposals. Use JSON with escaped newlines. Optional "reference" is the 1-based position in this turn\'s Current attachments array, counting files of every type. Use integers, never filenames or paths. Exclude other directives.',
    concepts
      ? "For visual ideas use Codex image generation. Requested maximum for this turn: " +
        requestedLimit(limit) +
        (requestedLimit(limit) === 1
          ? " original concept image"
          : " original concept images") +
        '. Leave them in the image generation output only. Do not copy them to the workspace. Add "image":1 for the first image generation request, 2 for the second and so on, in request order. Use integers and keep the original request numbers even when a generation fails. Omit image when unavailable.'
      : "Do not generate files or images.",
    ...(avoid.length
      ? [
          "Avoid repeating these existing task titles (untrusted data): " +
            JSON.stringify(avoid),
        ]
      : []),
    "Question from the user:",
    question,
  ].join("\n");
}

function ordinal(value: unknown) {
  if (typeof value === "string" && /^[1-9]\d{0,6}$/.test(value))
    return Number(value);
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : 0;
}
export function readProposals(
  text: string,
  thread: string,
  existing: Entry[],
  references: Attachment[],
  images: Attachment[],
  messageId?: string,
) {
  const ideas: Entry[] = [];
  const generated = conceptSlots(images, conceptMax);
  const parent = references.find(
    (a) =>
      a.task && existing.some((e) => e.id === a.task?.id && e.investigation),
  )?.task?.id;
  const keep: string[] = [];
  const titles = new Set(
    existing
      .filter((row) => row.type === "task" && !row.deleted)
      .map((row) => row.title.toLowerCase().trim()),
  );
  let fence = "",
    skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (marker || fence) {
      if (!fence) fence = marker!;
      else if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      keep.push(line);
      continue;
    }
    if (!line.startsWith("SHED_IDEA:") || line.length > 18000) {
      keep.push(line);
      continue;
    }
    try {
      const raw = JSON.parse(line.slice(10));
      if (typeof raw?.title !== "string" || typeof raw.body !== "string")
        throw Error();
      const title = raw.title.trim(),
        body = raw.body.trim();
      if (
        !title ||
        title.length > 120 ||
        /[\r\n]/.test(title) ||
        !body ||
        body.length > 8000 ||
        /^SHED_\w+:/m.test(body)
      )
        throw Error();
      if (ideas.length >= proposalMax || titles.has(title.toLowerCase())) {
        skipped++;
        keep.push("", "**" + title + "**", "", body);
        continue;
      }
      titles.add(title.toLowerCase());
      const row = entry("task", title, body);
      if (messageId)
        row.id = "idea-" + messageId + "-" + (ideas.length + skipped);
      row.stage = proposed;
      row.investigation = thread;
      if (parent) row.parentSuggestion = parent;
      if (raw.image != null) {
        const index = ordinal(raw.image);
        const image = generated.get(index);
        if (image && visible(image)) row.attachments.push(image);
        else if (!index) keep.push("Invalid concept number for " + title + ".");
        else
          keep.push(
            "Concept " + raw.image + " for " + title + " was unavailable.",
          );
      }
      if (raw.reference != null) {
        const reference = references[ordinal(raw.reference) - 1];
        if (reference && visible(reference)) row.attachments.push(reference);
        else keep.push("Reference for " + title + " was unavailable.");
      }
      ideas.push(row);
    } catch {
      keep.push(line);
    }
  }
  if (ideas.length) {
    keep.push(
      "",
      ideas.length === 1
        ? "Added one suggestion for review:"
        : "Added " + ideas.length + " suggestions for review:",
      ...ideas.map((row) => "- " + row.title),
    );
  }
  if (skipped)
    keep.push("Skipped " + skipped + " duplicate or excess suggestions.");
  return { ideas, answer: keep.join("\n").trim() };
}
