import { createPortal } from "react-dom";
import { useState } from "react";
import { Paperclip } from "lucide-react";
import { Modal } from "./ui";
import { documentSnapshot, localFile, sameFile } from "./files";
import { PreviewImage, type Attachment } from "./media";
import type { Chat, Project } from "./state";
import {
  choices,
  conceptMax,
  proposalMax,
  investigationHistory,
  visible,
  requestedLimit,
} from "./investigation";
import { dismissedIdeas, usable } from "./idea-review";

export function InvestigationContext({
  chat,
  project,
  add,
  refresh,
  local,
}: {
  chat: Chat;
  project: Project;
  add: (...files: Attachment[]) => void;
  refresh: () => void;
  local: boolean;
}) {
  const [open, show] = useState(false);
  const research = chat.investigation!;
  const history = investigationHistory(project, chat.id);
  const count = chat.attachments.length;
  const limit = requestedLimit(research.limit);
  const canGenerate = chat.agent === 0 && local && !chat.privateChat;
  return (
    <>
      <button
        type="button"
        onClick={() => show(true)}
        title="Choose feedback, project docs and previous images"
      >
        <Paperclip />
        References
      </button>
      <small className="investigationSummary">
        Read only / No subagents / Up to {proposalMax} suggestions /{" "}
        {history.length ? "Chat text and tools" : "No earlier messages"} /{" "}
        {count} {count === 1 ? "file" : "files"}
        {!canGenerate && research.concepts && (
          <span className="conceptBudget">
            Turn off concept images to continue. Only local Codex in a project
            investigation can request previews.
          </span>
        )}
        {canGenerate && research.concepts && (
          <span className="conceptBudget">
            <label>
              Ask Codex for
              <select
                aria-label="Concept image limit"
                value={limit}
                onChange={(e) => {
                  research.limit = requestedLimit(Number(e.target.value));
                  refresh();
                }}
              >
                {Array.from({ length: conceptMax }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
              {limit === 1 ? "image" : "images"} this turn
            </label>
            <span>
              Price unknown. May use credits. Shed keeps up to {limit}{" "}
              {limit === 1 ? "preview" : "previews"}. Codex may generate more.
              No spending cap.
            </span>
          </span>
        )}
      </small>
      {open &&
        createPortal(
          <ReferencePicker
            chat={chat}
            project={project}
            add={add}
            close={() => show(false)}
          />,
          document.body,
        )}
    </>
  );
}
function ReferencePicker({
  chat,
  project,
  add,
  close,
}: {
  chat: Chat;
  project: Project;
  add: (...files: Attachment[]) => void;
  close: () => void;
}) {
  const [ids, pick] = useState<string[]>([]);
  const [query, filter] = useState("");
  const [source] = useState(() => project.config?.projectId);
  const allowed = () =>
    visible(chat) &&
    project.chats.includes(chat) &&
    source === project.config?.projectId;
  const feedback = allowed() ? dismissedIdeas(project) : [];
  const snapshot = ({ row, text }: (typeof feedback)[number]) =>
    documentSnapshot("Dismissed - " + row.title, text, row.updated);
  const added = new Set(
    feedback
      .filter((decision) => {
        if (
          !chat.attachments.some(
            (a) => a.file?.lastModified === decision.row.updated,
          )
        )
          return false;
        const item = snapshot(decision);
        return chat.attachments.some((a) => sameFile(a, item));
      })
      .map((row) => row.key),
  );
  const [reasonsAtOpen] = useState(
    () => new Map(feedback.map((row) => [row.key, row.text])),
  );
  const concepts = feedback.flatMap((row) => row.images);
  const otherPictures = choices(project, chat.id);
  const pictures = [...otherPictures, ...concepts];
  const [imagesAtOpen] = useState(
    () => new Map(pictures.map((p) => [p.key, p.item.file])),
  );
  const docKey = (doc: { id: string; revision?: string; updated: number }) =>
    "doc/" + doc.id + "/" + (doc.revision || doc.updated);
  const attached = (item: Attachment) =>
    chat.attachments.some((a) => a.file === item.file);
  const docs = project.entries.filter(
    (e) => e.type === "doc" && usable(project, e),
  );
  const titles = project.entries
    .filter(
      (e) => e.type === "task" && usable(project, e) && e.stage !== "Dismissed",
    )
    .map((e) => e.title)
    .slice(0, 40);
  const [initialTitles] = useState(() => JSON.stringify(titles));
  const matches = (s: string) =>
    s.toLowerCase().includes(query.trim().toLowerCase());
  const alternatives = feedback.filter(
    ({ row, key, images }) =>
      matches(
        [
          row.title,
          row.dismissalReason,
          ...images.map((i) => i.item.name),
        ].join(" "),
      ) ||
      ids.includes(key) ||
      images.some((i) => ids.includes(i.key)),
  );
  const images = otherPictures.filter(
    (r) => matches(r.label + " " + r.item.name) || ids.includes(r.key),
  );
  const rows = docs.filter(
    (doc) => matches(doc.title + " " + doc.body) || ids.includes(docKey(doc)),
  );
  const tick = (id: string, label: string, disabled = false) => (
    <input
      type="checkbox"
      aria-label={label}
      disabled={disabled}
      checked={disabled || ids.includes(id)}
      onChange={(e) =>
        pick(e.target.checked ? [...ids, id] : ids.filter((s) => s !== id))
      }
    />
  );
  const selected = ids.filter(
    (id) =>
      pictures.some(
        (s) => s.key === id && imagesAtOpen.get(id) === s.item.file,
      ) ||
      feedback.some(
        (row) => row.key === id && row.text === reasonsAtOpen.get(id),
      ) ||
      docs.some((d) => docKey(d) === id) ||
      (id === "titles" &&
        titles.length &&
        initialTitles === JSON.stringify(titles)),
  );
  const selectedPhotos = new Map(
    pictures
      .filter((p) => ids.includes(p.key))
      .map((p) => [p.item.file, p.key]),
  );
  function gallery(pictures: typeof images, title?: string) {
    return (
      pictures.length > 0 && (
        <div className="referenceImages">
          {pictures.map(({ key, item, label }) => (
            <label key={key}>
              <PreviewImage item={item} />
              <span>
                {tick(
                  selectedPhotos.get(item.file) || key,
                  title ? item.name + " / " + title : item.name,
                  attached(item),
                )}
                {item.name}
              </span>
              {(attached(item) || !title) && (
                <small>{attached(item) ? "In draft" : label}</small>
              )}
            </label>
          ))}
        </div>
      )
    );
  }
  function apply() {
    if (!allowed() || selected.length !== ids.length) return;
    const files: Attachment[] = [];
    for (const key of selected) {
      const photo = pictures.find((r) => r.key === key);
      if (photo) files.push(photo.item);
      const decision = feedback.find((row) => row.key === key);
      if (decision) files.push(snapshot(decision));
      const doc = docs.find((d) => docKey(d) === key);
      if (doc) files.push(documentSnapshot(doc.title, doc.body, doc.updated));
      if (key === "titles")
        files.push(
          localFile(
            new File([titles.join("\n")], "task-titles.txt", {
              type: "text/plain",
            }),
          ),
        );
    }
    add(...files);
    close();
  }
  return (
    <Modal title="Investigation references" close={close} wide>
      <p>
        The agent can read this workspace and earlier chat messages. Only files
        in your draft go with the next request. Docs include text only.
        {project.config && " Project members can see sent references."}
      </p>
      <input
        type="search"
        className="referenceFilter"
        aria-label="Find references"
        placeholder="Find feedback, concepts, screenshots or docs"
        value={query}
        onChange={(e) => filter(e.target.value)}
      />
      <section className="referenceList">
        {!!alternatives.length && (
          <details
            className="priorIdeas"
            key={query.trim() ? "filtered" : "all"}
            open={!!query.trim()}
          >
            <summary>Dismissed suggestions ({alternatives.length})</summary>
            <small>
              Select feedback and images separately. Feedback includes only the
              title and reason.
            </small>
            {alternatives.map(({ row, key, images }) => (
              <div key={key} className="priorIdea">
                <label>
                  {tick(
                    key,
                    "Dismissed suggestion / " + row.title,
                    added.has(key),
                  )}
                  <span>
                    <strong>Dismissed suggestion: {row.title}</strong>
                    {added.has(key) && <small> In draft</small>}
                    {row.dismissalReason && (
                      <span>Reason: {row.dismissalReason}</span>
                    )}
                  </span>
                </label>
                {gallery(images, row.title)}
              </div>
            ))}
          </details>
        )}
        {gallery(images)}
        {rows.map((doc) => (
          <div key={doc.id}>
            <label className="row">
              {tick(docKey(doc), doc.title)}
              {doc.title}
              <small>Project doc</small>
            </label>
            <details>
              <summary>Read text</summary>
              <p>{doc.body}</p>
            </details>
          </div>
        ))}
        {!!titles.length && matches("task titles") && (
          <div>
            <label className="row">
              {tick("titles", "Task titles")}Task titles
              <small>{titles.length} titles</small>
            </label>
            <details>
              <summary>Read titles</summary>
              <p>{titles.join("\n")}</p>
            </details>
          </div>
        )}
        {!alternatives.length &&
          !images.length &&
          !rows.length &&
          !(titles.length && matches("task titles")) && (
            <p>
              {query
                ? "No matching references."
                : "No prior images, project docs or tasks. Attach files from your device or workspace in the composer."}
            </p>
          )}
      </section>
      <footer className="row">
        <small className="grow">
          {selected.length !== ids.length
            ? "References changed. Reopen this list."
            : selected.length + " to add"}
        </small>
        <button onClick={close}>Cancel</button>
        <button
          className="primary"
          disabled={
            !selected.length || selected.length !== ids.length || !allowed()
          }
          onClick={apply}
        >
          Add to draft
        </button>
      </footer>
    </Modal>
  );
}
