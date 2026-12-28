import { useState } from "react";
import { createPortal } from "react-dom";
import { BookOpenText, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Modal } from "./ui";
import { AttachIcon } from "./chat-actions";
import { promptAttachment } from "./files";
import { confirmAction } from "./confirm";
import { searchText } from "./search";
import { builtInPrompts, type SavedPrompt } from "./prompts";
import type { Attachment } from "./media";

const key = "shed.prompts.v1";
function loadPrompts(): SavedPrompt[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(rows))
      return rows.filter(
        (row) => typeof row?.title === "string" && typeof row.body === "string",
      );
  } catch {}
  return [];
}

export function PromptLibrary({
  draft,
  attach,
  close,
}: {
  draft: string;
  attach: (a: Attachment) => void;
  close: () => void;
}) {
  const [custom, setCustom] = useState(loadPrompts);
  const [query, search] = useState("");
  const [error, fail] = useState("");
  const [original, select] = useState<SavedPrompt>();
  const [edit, change] = useState<SavedPrompt>();
  const saved = !!original && custom.includes(original);
  const builtIn = !!original && builtInPrompts.includes(original);
  const dirty =
    !!edit && (edit.title !== original?.title || edit.body !== original?.body);
  const value = {
    title: edit?.title.trim() ?? "",
    body: edit?.body.trim() ?? "",
  };
  const duplicate = [...custom, ...builtInPrompts].some(
    (row) =>
      row !== original && row.title.toLowerCase() === value.title.toLowerCase(),
  );
  const valid = value.title && value.body && !duplicate;
  const open = (item: SavedPrompt = { title: "", body: "" }) => {
    fail("");
    select(item);
    change(item);
  };
  const leave = async (dismiss = false) => {
    if (dirty && !(await confirmAction("Discard your prompt edits?"))) return;
    if (dismiss) close();
    else {
      fail("");
      change(undefined);
    }
  };
  const attachPrompt = (item: SavedPrompt) => {
    close();
    attach(promptAttachment(item));
  };
  const write = (rows: SavedPrompt[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(rows));
      setCustom(rows);
      fail("");
      return true;
    } catch {
      fail(
        "Cannot save this prompt. Check the available storage on this device.",
      );
      return false;
    }
  };
  const save = (include: boolean) => {
    if (!valid || builtIn) return;
    if (!write([value, ...custom.filter((item) => item !== original)])) return;
    if (include) attachPrompt(value);
    else {
      search("");
      change(undefined);
    }
  };
  const group = (name: string, rows: SavedPrompt[]) => {
    const matches = rows.filter((item) =>
      searchText(item.title + " " + item.body, query),
    );
    if (!matches.length) return null;
    return (
      <section>
        <h3>{name}</h3>
        {matches.map((item) => (
          <div className="row" key={item.title}>
            <button type="button" className="grow" onClick={() => open(item)}>
              <BookOpenText />
              <span>
                <strong>{item.title}</strong>
                <small>{item.body}</small>
              </span>
            </button>
            <button
              title={"Attach prompt " + item.title}
              onClick={() => attachPrompt(item)}
            >
              <AttachIcon />
            </button>
          </div>
        ))}
      </section>
    );
  };
  const mine = group("My prompts", custom);
  const defaults = group("Built in", builtInPrompts);
  return createPortal(
    <Modal
      title={
        !edit
          ? "Prompt library"
          : builtIn
            ? "Built-in prompt"
            : saved
              ? "Edit prompt"
              : "New prompt"
      }
      close={() => leave(true)}
    >
      {!edit ? (
        <>
          <div className="row promptFind">
            <Search />
            <input
              autoFocus
              className="grow"
              value={query}
              onChange={(e) => search(e.target.value)}
              aria-label="Find a prompt"
              placeholder="Find a prompt"
            />
            <button className="outline" onClick={() => open()}>
              <Plus />
              New prompt
            </button>
          </div>
          <div className="promptGroups">
            {mine}
            {defaults}
            {!mine && !defaults && <p>No matching prompts.</p>}
          </div>
          <footer className="row">
            <small className="grow">My prompts are saved on this device.</small>
            {!!draft.trim() && (
              <button onClick={() => open({ title: "", body: draft.trim() })}>
                <Pencil />
                Save current draft
              </button>
            )}
          </footer>
        </>
      ) : (
        <>
          <div className="promptFields">
            <label>
              Name
              <input
                autoFocus={!builtIn}
                readOnly={builtIn}
                maxLength={70}
                value={edit.title}
                placeholder="Playtest review"
                onChange={(e) => change({ ...edit, title: e.target.value })}
              />
            </label>
            <label>
              Instructions
              <textarea
                readOnly={builtIn}
                rows={8}
                maxLength={16000}
                value={edit.body}
                placeholder="What should the agent do?"
                onChange={(e) => change({ ...edit, body: e.target.value })}
              />
            </label>
            {duplicate && <p role="alert">Pick a different prompt name.</p>}
            {error && <p role="alert">{error}</p>}
            <small>
              Attaching a prompt adds a copy to your message. Later edits only
              affect new copies.
            </small>
          </div>
          <footer className="row">
            <button onClick={() => leave()}>Back</button>
            {saved && (
              <button
                title="Delete prompt"
                onClick={async () => {
                  if (
                    (await confirmAction(
                      "Delete this prompt from your library? Attached copies will remain available.",
                    )) &&
                    write(custom.filter((item) => item !== original))
                  )
                    change(undefined);
                }}
              >
                <Trash2 />
              </button>
            )}
            <div className="grow" />
            {builtIn ? (
              <button
                onClick={() => open({ ...edit, title: edit.title + " copy" })}
              >
                Make a copy
              </button>
            ) : (
              <button disabled={!valid} onClick={() => save(false)}>
                Save
              </button>
            )}
            <button
              className="primary"
              disabled={!valid}
              onClick={() =>
                builtIn || (saved && !dirty) ? attachPrompt(value) : save(true)
              }
            >
              <AttachIcon />
              {builtIn || (saved && !dirty)
                ? "Attach prompt"
                : "Save and attach"}
            </button>
          </footer>
        </>
      )}
    </Modal>,
    document.body,
  );
}
