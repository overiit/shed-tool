import { ArrowUpRight, Plus, RotateCcw, X } from "lucide-react";
import { dismissed, proposed } from "./investigation";
import { Chips } from "./ui";
import { kind, PreviewImage, type Attachment } from "./media";
import type { Workspace } from "./session";
import { lanes, type Entry } from "./state";

export function SuggestionPool({
  ws,
  rows,
  past,
  scope,
  searched,
  clear,
  edit,
  preview,
  investigate,
}: {
  ws: Workspace;
  rows: Entry[];
  past: boolean;
  scope: string;
  searched: boolean;
  clear: () => void;
  edit: (item: Entry) => void;
  preview: (item: Attachment) => void;
  investigate: (item?: Entry, resume?: boolean) => void;
}) {
  const source = (id?: string) =>
    ws.p.chats.find((c) => c.id === id && c.investigation);
  const move = (row: Entry, stage: string) => {
    ws.edit({ ...row, stage });
    if (stage === lanes[0]) ws.notify("Added to the task board");
  };
  return (
    <div className="proposalScroll grow">
      {scope && (
        <div className="row scopeFilter">
          <button
            className="outline"
            onClick={clear}
            title="Show all suggestions"
          >
            <span>{source(scope)?.title || "This investigation"}</span> <X />
          </button>
          {rows.length > 0 && source(scope) && (
            <button onClick={() => investigate(rows[0], true)}>
              Open investigation <ArrowUpRight />
            </button>
          )}
        </div>
      )}
      {!rows.length ? (
        <div className="catalogBlank">
          <strong>
            {searched
              ? "No matching suggestions"
              : past
                ? "No dismissed suggestions"
                : scope
                  ? "No pending suggestions in this investigation"
                  : "Explore an idea before planning work"}
          </strong>
          {!past && !searched && (
            <p>
              Start a read-only chat to investigate a question. Compare options
              here and choose which ones belong on your task board.
            </p>
          )}
          {searched || scope ? (
            <button className="outline" onClick={clear}>
              Show all suggestions
            </button>
          ) : (
            !past && (
              <button className="outline" onClick={() => investigate()}>
                Start an investigation
              </button>
            )
          )}
        </div>
      ) : (
        <div className="proposalGrid">
          {rows.map((row) => {
            const cover = row.attachments.find(
              (item) => kind(item) === "Image",
            );
            const thread = source(row.investigation);
            return (
              <article key={row.id} className="proposal">
                {cover && (
                  <button
                    className="proposalImage"
                    onClick={() => preview(cover)}
                    title={"Preview " + row.title}
                  >
                    <PreviewImage item={cover} />
                  </button>
                )}
                <div className="proposalContent">
                  {!scope &&
                    (thread ? (
                      <button
                        className="proposalSource"
                        title="Open investigation"
                        onClick={() => investigate(row, true)}
                      >
                        <span>{thread.title}</span>
                        <ArrowUpRight />
                      </button>
                    ) : (
                      <small>{row.creator || "Suggestion"}</small>
                    ))}
                  <button
                    className="proposalText"
                    aria-label={row.title}
                    onClick={() => edit(row)}
                  >
                    <strong>{row.title}</strong>
                    <span>{row.body}</span>
                  </button>
                  <Chips
                    items={row.attachments.filter((item) => item !== cover)}
                    show={preview}
                  />
                  <div className="row wrap proposalFoot">
                    {past ? (
                      <button onClick={() => move(row, proposed)}>
                        <RotateCcw />
                        Restore
                      </button>
                    ) : (
                      <>
                        <button
                          className="outline"
                          onClick={() => move(row, lanes[0])}
                        >
                          <Plus />
                          Accept as task
                        </button>
                        <button onClick={() => investigate(row)}>
                          Refine in chat
                        </button>
                        <div className="grow" />
                        <button
                          title="Dismiss suggestion"
                          onClick={() => move(row, dismissed)}
                        >
                          <X />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
