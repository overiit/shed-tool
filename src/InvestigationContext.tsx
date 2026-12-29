import { createPortal } from "react-dom";
import { useState } from "react";
import { Paperclip } from "lucide-react";
import { Modal } from "./ui";
import { documentSnapshot, localFile } from "./files";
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
import { usable } from "./idea-review";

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
        title="Choose project docs and previous images"
      >
        <Paperclip />
        References
      </button>
      <small className="investigationSummary">
        Read only / No subagents / Up to {proposalMax} suggestions /{" "}
        {history.length ? "Chat text and tools" : "No earlier messages"} /{" "}
        {count} {count === 1 ? "file" : "files"}
        {chat.agent === 0 && !canGenerate && research.concepts && (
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
  const pictures = choices(project, chat.id);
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
  const images = pictures.filter(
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
      docs.some((d) => docKey(d) === id) ||
      (id === "titles" &&
        titles.length &&
        initialTitles === JSON.stringify(titles)),
  );
  function apply() {
    if (
      !visible(chat) ||
      source !== project.config?.projectId ||
      selected.length !== ids.length
    )
      return;
    const files: Attachment[] = [];
    for (const key of selected) {
      const photo = pictures.find((r) => r.key === key);
      if (photo) files.push(photo.item);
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
        The agent can read this workspace and earlier messages in this chat.
        Only files in your draft go with the next request. Docs are text
        snapshots without attachments.
      </p>
      {project.config && <p>Sent references are visible to project members.</p>}
      <input
        type="search"
        className="referenceFilter"
        aria-label="Find references"
        placeholder="Find a concept, screenshot or document"
        value={query}
        onChange={(e) => filter(e.target.value)}
      />
      <section className="referenceList">
        {!!images.length && (
          <div className="referenceImages">
            {images.map(({ key, item, label }) => (
              <label key={key}>
                <PreviewImage item={item} />
                <span>
                  {tick(key, item.name, attached(item))}
                  {item.name}
                </span>
                <small>{attached(item) ? "In draft" : label}</small>
              </label>
            ))}
          </div>
        )}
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
        {!images.length &&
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
            !selected.length ||
            selected.length !== ids.length ||
            source !== project.config?.projectId ||
            !visible(chat)
          }
          onClick={apply}
        >
          Add to draft
        </button>
      </footer>
    </Modal>
  );
}
