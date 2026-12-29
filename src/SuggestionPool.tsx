import { IdeaChoice } from "./IdeaChoice";
import {
  available,
  likelyMatch,
  openTask,
  usable,
  type IdeaDraft,
} from "./idea-review";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  LayoutGrid,
  PanelsLeftRight,
  Paperclip,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, useMemo } from "react";
import { Pop } from "./controls";
import {
  dismissed,
  proposed,
  investigationChat,
  inPool,
} from "./investigation";
import { Chips, Modal } from "./ui";
import { reasonLimit } from "../sync/protocol";
import { kind, PreviewImage, type Attachment } from "./media";
import type { Workspace } from "./session";
import { lanes, type Entry } from "./state";

type Pool = {
  ws: Workspace;
  rows: Entry[];
  past: boolean;
  scope: string;
  inspect: boolean;
};
const source = (ws: Workspace, id?: string) => investigationChat(ws.p, id);

export function PoolTools({
  ws,
  rows,
  past,
  setPast,
  scope,
  setScope,
  inspect,
  setInspect,
}: Pool & {
  setPast: (value: boolean) => void;
  setScope: (value: string) => void;
  setInspect: (value: boolean) => void;
}) {
  const sources = new Map<string, number>([["", rows.length]]);
  for (const { investigation: id } of rows)
    if (id) sources.set(id, (sources.get(id) || 0) + 1);
  function layout(details: boolean) {
    setInspect(details);
    localStorage.setItem("shed.poolView", details ? "inspect" : "cards");
  }
  return (
    <div className="row poolTools">
      {(sources.size > 1 || scope) && (
        <Pop
          cls="poolSource"
          title="Source investigation"
          label={
            <span>
              {scope
                ? source(ws, scope)?.title || "This investigation"
                : "All threads"}
            </span>
          }
        >
          {(close) =>
            Array.from(sources, ([id, count]) => (
              <button
                key={id}
                className="threadOption"
                aria-pressed={scope === id}
                onClick={() => {
                  setScope(id);
                  close();
                }}
              >
                <span className="grow">
                  {id
                    ? source(ws, id)?.title || "Investigation " + id.slice(0, 6)
                    : "All threads"}
                </span>
                <small>{count}</small>
                {scope === id && <Check />}
              </button>
            ))
          }
        </Pop>
      )}
      <button aria-pressed={past} onClick={() => setPast(!past)}>
        {past ? "Back to suggestions" : "Dismissed"}
      </button>
      <div className="row poolLayout">
        <button
          title="Suggestion cards"
          aria-pressed={!inspect}
          onClick={() => layout(false)}
        >
          <LayoutGrid />
        </button>
        <button
          title="Inspect suggestions"
          aria-pressed={inspect}
          onClick={() => layout(true)}
        >
          <PanelsLeftRight />
        </button>
      </div>
    </div>
  );
}

function DismissIdea({
  ws,
  row,
  close,
  save,
}: {
  ws: Workspace;
  row: Entry;
  close: () => void;
  save: (reason: string) => void;
}) {
  const [opened] = useState(() => ({ ...row }));
  const [reason, write] = useState(opened.dismissalReason || "");
  const editing = opened.stage === dismissed;
  const valid = () =>
    row.updated === opened.updated &&
    row.revision === opened.revision &&
    row.sharedProject === opened.sharedProject &&
    row.stage === opened.stage &&
    ws.p.entries.includes(row) &&
    usable(ws.p, row) &&
    inPool(row);
  return (
    <Modal
      title={editing ? "Reason for dismissal" : "Dismiss suggestion?"}
      close={close}
    >
      <strong className="dismissTitle">{opened.title}</strong>
      <label>
        Reason (optional)
        <textarea
          className="dismissReason"
          autoFocus
          maxLength={reasonLimit}
          placeholder="What should a future investigation avoid?"
          value={reason}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <p>
        {opened.sharedProject
          ? "Everyone on this project can see the reason. "
          : "Saved on this device. "}
        The idea and its files stay in Dismissed. Choose References in an
        investigation to include this feedback.
      </p>
      {!valid() && (
        <p role="alert">This suggestion changed. Reopen it before saving.</p>
      )}
      <footer className="row">
        <span className="grow" />
        <button onClick={close}>Cancel</button>
        <button
          className="primary"
          disabled={!valid()}
          onClick={() => {
            if (valid()) save(reason.trim());
          }}
        >
          {editing ? "Save reason" : "Dismiss"}
        </button>
      </footer>
    </Modal>
  );
}

export function SuggestionPool({
  plan,
  useReference,
  ws,
  rows,
  past,
  scope,
  inspect,
  searched,
  review,
  clear,
  edit,
  preview,
  investigate,
}: Pool & {
  useReference: (row: Entry, item: Attachment) => void;
  plan: (draft: IdeaDraft) => void;
  searched: boolean;
  review: (row: Entry) => void;
  clear: () => void;
  edit: (item: Entry) => void;
  preview: (item: Attachment) => void;
  investigate: (item?: Entry, resume?: string) => void;
}) {
  const [compare, setCompare] = useState<Entry>();
  const [decline, setDecline] = useState<Entry>();
  const [picked, pick] = useState(rows[0]?.id || "");
  const first = rows[0]?.id;
  useEffect(() => {
    if (!picked && first) pick(first);
  }, [picked, first]);
  const index = rows.findIndex((row) => row.id === picked);
  const selected = rows[index];
  const list = useRef<HTMLDivElement>(null);
  const empty = useRef<HTMLDivElement>(null);
  function focus(at: number) {
    const row = rows[at];
    if (!row) return;
    pick(row.id);
    (list.current?.children[at] as HTMLButtonElement)?.focus();
  }
  const move = (row: Entry, stage: string) => {
    if (inspect && stage !== row.stage) {
      pick((rows[index + 1] || rows[index - 1])?.id || "");
      requestAnimationFrame(() =>
        (
          list.current?.querySelector<HTMLButtonElement>(
            'button[aria-current="true"]',
          ) || empty.current
        )?.focus(),
      );
    }
    ws.edit({ ...row, stage });
    if (stage === lanes[0]) ws.notify("Added to the task board");
  };
  const choices = available(ws.p).filter((row) => inPool(row) || openTask(row));
  const titles = JSON.stringify(choices.map((e) => [e.id, e.title, e.stage]));
  const matches = useMemo(() => {
    const ordered = choices
      .slice()
      .sort((a, b) => Number(inPool(a)) - Number(inPool(b)));
    return new Map(
      choices
        .filter(inPool)
        .map((row) => [
          row.id,
          ordered.find(
            (e) => e.id !== row.id && likelyMatch(e.title, row.title),
          ),
        ]),
    );
  }, [titles]);
  const actions = (row: Entry, similar?: Entry) => (
    <div className="row wrap proposalFoot">
      {past ? (
        <>
          <button
            title="Return to suggestions and clear the dismissal reason"
            onClick={() => move(row, proposed)}
          >
            <RotateCcw /> Restore
          </button>
          <button onClick={() => setDecline(row)}>
            {row.dismissalReason ? "Edit reason" : "Add reason"}
          </button>
        </>
      ) : (
        <>
          <button
            className={inspect ? "primary" : "outline"}
            onClick={() => (similar ? review(row) : move(row, lanes[0]))}
          >
            <Plus /> {similar ? "Review match" : "Accept as task"}
          </button>
          <button onClick={() => investigate(row)}>Refine in chat</button>
          <button
            title={
              rows.length > 1
                ? "Compare suggestions side by side"
                : "Review a workspace draft without accepting a task"
            }
            onClick={() => setCompare(row)}
          >
            {rows.length > 1 ? "Compare" : "Workspace draft"}
          </button>
          <div className="grow" />
          <button title="Dismiss suggestion" onClick={() => setDecline(row)}>
            <X />
            {inspect && <span>Dismiss</span>}
          </button>
        </>
      )}
    </div>
  );
  function content(row: Entry) {
    const similar = matches.get(row.id);
    const parent =
      row.parentSuggestion &&
      ws.p.entries.find(
        (e) =>
          e.id === row.parentSuggestion &&
          e.investigation &&
          !e.deleted &&
          e.sharedProject === row.sharedProject,
      );
    const cover = row.attachments.find((item) => kind(item) === "Image");
    const thread = source(ws, row.investigation);
    const image = cover && (
      <button
        className="proposalImage"
        onClick={() => preview(cover)}
        title={"Preview " + row.title}
      >
        <PreviewImage item={cover} />
      </button>
    );
    return (
      <article key={row.id} className={inspect ? "proposalDetail" : "proposal"}>
        {!inspect && image}
        <div className="proposalContent">
          {thread ? (
            <button
              className="proposalSource"
              title="Open investigation"
              onClick={() => investigate(row, row.investigation)}
            >
              <span>{thread.title}</span>
              <ArrowUpRight />
            </button>
          ) : (
            <small>{row.creator || "Suggestion"}</small>
          )}
          {parent && (
            <small className="proposalParent">
              Refined from{" "}
              <button onClick={() => edit(parent)}>{parent.title}</button>
            </small>
          )}
          <button
            className="proposalText"
            aria-label={row.title}
            title="Edit suggestion"
            onClick={() => edit(row)}
          >
            <strong>{row.title}</strong>
            {!inspect && <span>{row.body}</span>}
          </button>
          {past && row.dismissalReason && (
            <div className="dismissNote">
              <small>Why it was dismissed</small>
              {row.dismissalReason}
            </div>
          )}
          {inspect && (
            <>
              <p>{row.body}</p>
              {image}
            </>
          )}
          <Chips
            items={row.attachments.filter((item) => item !== cover)}
            show={preview}
          />
          {cover?.file && (
            <button
              className="reviewIdea"
              title="Attach to an investigation draft"
              onClick={() => useReference(row, cover)}
            >
              <Paperclip /> Use as reference
            </button>
          )}
          {!past && (
            <button className="reviewIdea" onClick={() => review(row)}>
              {similar ? (
                <>
                  <span>
                    Similar {inPool(similar) ? "idea" : "task"} /{" "}
                    {similar.title}
                  </span>
                  <ChevronRight />
                </>
              ) : (
                <>
                  Review &amp; combine <ChevronRight />
                </>
              )}
            </button>
          )}
          {!inspect && actions(row, similar)}
        </div>
        {inspect && actions(row, similar)}
      </article>
    );
  }
  if (!rows.length && !decline)
    return (
      <div className="catalogBlank" ref={empty} tabIndex={-1}>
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
    );
  const dialog = decline ? (
    <DismissIdea
      ws={ws}
      row={decline}
      close={() => setDecline(undefined)}
      save={(reason) => {
        setDecline(undefined);
        move({ ...decline, dismissalReason: reason || undefined }, dismissed);
      }}
    />
  ) : (
    compare && (
      <IdeaChoice
        project={ws.p}
        rows={rows}
        first={compare}
        preview={preview}
        plan={plan}
        close={() => setCompare(undefined)}
      />
    )
  );
  if (!inspect)
    return (
      <div className="proposalScroll grow">
        <div className="proposalGrid">{rows.map(content)}</div>
        {dialog}
      </div>
    );
  return (
    <div className="proposalInspector grow">
      <div
        className="proposalList"
        ref={list}
        role="group"
        aria-label="Suggestions"
        onKeyDown={(e) => {
          const at = {
            ArrowDown: index + 1,
            ArrowUp: index - 1,
            Home: 0,
            End: rows.length - 1,
          }[e.key];
          if (at == null || e.altKey || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          focus(at);
        }}
      >
        {rows.map((row, i) => (
          <button
            key={row.id}
            aria-label={row.title}
            aria-current={index === i}
            tabIndex={Math.max(index, 0) === i ? 0 : -1}
            onClick={() => pick(row.id)}
          >
            <span>
              <strong>{row.title}</strong>
              <span>{row.dismissalReason || row.body}</span>
              {!!row.attachments.length && (
                <small>
                  <Paperclip />
                  {row.attachments[0].name}
                  {row.attachments.length > 1 &&
                    " +" + (row.attachments.length - 1)}
                </small>
              )}
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
      {dialog}
      {selected ? (
        content(selected)
      ) : (
        <div className="catalogBlank">
          <strong>This suggestion is no longer in the list</strong>
          <p>Choose another suggestion to review.</p>
        </div>
      )}
    </div>
  );
}
