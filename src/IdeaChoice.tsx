import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "./ui";
import { PreviewImage, type Attachment } from "./media";
import {
  ideaOption,
  ideaDraft,
  currentOption,
  type IdeaDraft,
} from "./idea-review";
import type { Entry, Project } from "./state";

export function IdeaChoice({
  project,
  rows,
  first,
  close,
  plan,
  preview,
}: {
  project: Project;
  rows: Entry[];
  first: Entry;
  close: () => void;
  plan: (draft: IdeaDraft) => void;
  preview: (item: Attachment) => void;
}) {
  const [options, set] = useState(() => {
    const other =
      rows.find(
        (row) => row !== first && row.investigation === first.investigation,
      ) ?? rows.find((row) => row !== first);
    return (other ? [first, other] : [first]).map(ideaOption);
  });
  const [side, choose] = useState(0);
  const [positions, show] = useState([0, 0]);
  const [include, attach] = useState(true);
  const group = useId();
  const [changed, invalidate] = useState(false);
  const current =
    !changed &&
    options.every((o) => rows.includes(o.row) && currentOption(project, o));
  const preferred = options[side];
  const image = preferred.images[positions[side]];
  const pair = options.length === 2;
  return createPortal(
    <Modal
      wide={pair}
      title={pair ? "Compare suggestions" : "Workspace draft"}
      close={close}
    >
      {current ? (
        <>
          <div className="ideaOptions">
            {options.map((option, i) => {
              const { row, images, body } = option;
              const shown = images[positions[i]];
              const label = i === 0 ? "A" : "B";
              return (
                <section key={row.id} data-chosen={i === side}>
                  {pair ? (
                    <div className="row">
                      <label className="row">
                        <input
                          type="radio"
                          name={group}
                          aria-label={"Choose " + row.title}
                          checked={i === side}
                          onChange={() => choose(i)}
                        />
                        {label}
                      </label>
                      <select
                        className="grow"
                        aria-label={"Suggestion " + label}
                        value={row.id}
                        onChange={(e) => {
                          const next = rows.find(
                            (x) => x.id === e.target.value,
                          );
                          if (!next) return;
                          set(
                            options.map((o, n) =>
                              n === i ? ideaOption(next) : o,
                            ),
                          );
                          show(positions.map((v, n) => (n === i ? 0 : v)));
                        }}
                      >
                        {rows
                          .filter((x) => x !== options[1 - i].row)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.title}
                            </option>
                          ))}
                      </select>
                    </div>
                  ) : (
                    <strong>{row.title}</strong>
                  )}
                  {shown && (
                    <>
                      <button
                        className="choiceImage"
                        title={"Preview " + shown.name}
                        onClick={() => preview(shown)}
                      >
                        <PreviewImage item={shown} />
                      </button>
                      {images.length === 1 ? (
                        <small>{shown.name}</small>
                      ) : (
                        <div
                          className="row choiceImages"
                          role="group"
                          aria-label={"Images for " + row.title}
                        >
                          {images.map((item, k) => (
                            <button
                              key={k}
                              aria-pressed={shown === item}
                              title={item.name}
                              onClick={() =>
                                show(positions.map((v, n) => (n === i ? k : v)))
                              }
                            >
                              {item.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  <p>{body}</p>
                </section>
              );
            })}
          </div>
          <div className="choiceSummary">
            <strong>
              Draft from {pair ? (side ? "B" : "A") + " / " : ""}
              {preferred.title}
            </strong>
            {image && (
              <label className="row">
                <input
                  type="checkbox"
                  checked={include}
                  onChange={(e) => attach(e.target.checked)}
                />
                Include {image.name}
              </label>
            )}
            <p>
              Only this idea's title, description and any checked image go into
              the editable draft.{" "}
              {project.config &&
                "Sent messages and files are shared with the team."}
            </p>
          </div>
          <footer className="row">
            <small className="grow">
              The draft leaves your task board and project files unchanged.
            </small>
            <button
              className="primary"
              onClick={() => {
                const draft = ideaDraft(
                  project,
                  preferred,
                  include ? image : undefined,
                );
                if (draft) plan(draft);
                else invalidate(true);
              }}
            >
              Open workspace draft
            </button>
          </footer>
        </>
      ) : (
        <p role="status">
          A suggestion changed or left the pool. Reopen it to review the latest
          version.
        </p>
      )}
    </Modal>,
    document.body,
  );
}
