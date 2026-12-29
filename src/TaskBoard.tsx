import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Ellipsis, Paperclip, Plus, Trash2 } from "lucide-react";
import { Pop } from "./controls";
import { RightClick } from "./Navigation";
import { kind, PreviewImage } from "./media";
import { lanes, type Entry } from "./state";
import type { Workspace } from "./session";

import { confirmAction } from "./confirm";
export const confirmRemoveTask = () =>
  confirmAction(
    "Remove this task from the board for everyone? Restore it in Archived items.",
  );
const mime = "application/x-shed-task";
const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});
const stage = (task: Entry) =>
  lanes.includes(task.stage || "") ? task.stage : lanes[0];
function summary(markdown: string) {
  return markdown
    .slice(0, 512)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[#>*+-]+|\d+\.)\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 175);
}

function Marker({ index }: { index: number }) {
  return (
    <svg
      className="laneMarker"
      data-stage={index}
      aria-hidden
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {index === 0 ? (
        <path d="M3 5.5V4a1 1 0 0 1 1-1h1.5 M9 3h2 M14.5 3H16a1 1 0 0 1 1 1v1.5 M17 9v2 M17 14.5V16a1 1 0 0 1-1 1h-1.5 M11 17H9 M5.5 17H4a1 1 0 0 1-1-1v-1.5 M3 11V9" />
      ) : index === 1 ? (
        <>
          <path d="M3 8V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3M3 11h14v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
          <path d="m3 15 4-4m-1 6 6-6m-1 6 6-6" />
        </>
      ) : index === 2 ? (
        <>
          <path d="M1.5 10q8.5-13 17 0-8.5 13-17 0Z" />
          <circle cx="10" cy="10" r="2.4" />
        </>
      ) : (
        <path d="m6.5 9.5 3 3L17 4M17 10v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6" />
      )}
    </svg>
  );
}

function mark(card: HTMLElement, active: boolean) {
  for (const button of card.querySelectorAll<HTMLButtonElement>(
    ":scope > button",
  )) {
    const stop = active ? 0 : -1;
    if (button.tabIndex !== stop) button.tabIndex = stop;
  }
}

export function TaskBoard({
  rows,
  ws,
  list,
  create,
  edit,
  start,
  filtered,
  filter,
  setFilter,
  focusSearch,
}: {
  rows: Entry[];
  ws: Workspace;
  list: boolean;
  filtered: boolean;
  filter: string;
  setFilter: (value: string) => void;
  focusSearch: () => void;
  create: (stage: string) => void;
  edit: (task: Entry) => void;
  start: (task: Entry) => void;
}) {
  const menu = useContext(RightClick);
  const board = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Entry>();
  const [over, highlight] = useState<string>();
  const [status, announce] = useState("");
  const [compact, density] = useState(
    () => localStorage.getItem("taskCompact") === "true",
  );

  const branches = [
    ...new Set(rows.flatMap((r) => (r.branch ? [r.branch] : []))),
  ].sort();
  const scope = branches.includes(filter) ? filter : "";
  const visibleRows = scope ? rows.filter((r) => r.branch === scope) : rows;
  const groups = lanes.map((lane) =>
    visibleRows.filter((row) => stage(row) === lane),
  );
  function focusLane(index: number, offset = 0) {
    const section = board.current?.querySelector<HTMLElement>(
      'section[data-stage="' + index + '"]',
    );
    if (!section) return;
    const items = section.querySelectorAll<HTMLButtonElement>("[data-task]");
    const target =
      items[Math.min(items.length - 1, offset)] ??
      section.querySelector<HTMLButtonElement>(".laneCreate");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  const cards = () =>
    Array.from(
      board.current?.querySelectorAll<HTMLButtonElement>("[data-task]") || [],
    );
  const move = (task: Entry, lane: string, focus = false) => {
    if (stage(task) === lane || task.deleted) return;
    const index = focus
      ? cards().findIndex((el) => el.dataset.task === task.id)
      : -1;
    ws.edit({ ...task, stage: lane });
    announce("Moved " + task.title + " to " + lane);
    if (focus)
      requestAnimationFrame(() => {
        const visible = cards();
        const next =
          visible.find((el) => el.dataset.task === task.id) ??
          visible[Math.min(index, visible.length - 1)];
        if (next) next.focus();
        else focusSearch();
      });
  };
  const reset = () => {
    setDrag(undefined);
    highlight(undefined);
  };
  const remove = async (task: Entry) => {
    const { revision, updated } = task;
    if (!(await confirmRemoveTask())) return;
    const current = ws.p.entries.find((item) => item.id === task.id);
    if (!current || current.deleted) return;
    if (current.revision !== revision || current.updated !== updated) {
      ws.notify("This task changed. Review it before removing.");
      return;
    }
    ws.edit({ ...current, deleted: true });
  };
  const rendered = useMemo(
    () =>
      groups.map((tasks, index) => {
        const lane = lanes[index];
        return tasks.map((task, offset) => {
          const body = compact ? "" : summary(task.body);
          const updated = new Date(task.updated);
          const cover =
            !list &&
            !compact &&
            task.attachments.find((item) => kind(item) === "Image");
          const actions = [
            { name: "Edit task", run: () => edit(task) },
            {
              name: task.thread ? "Continue work" : "Start in new workspace",
              run: () => start(task),
            },
            ...lanes
              .filter((l) => l !== lane)
              .map((l) => ({
                name: "Move to " + l,
                laneIndex: lanes.indexOf(l),
                run: () => move(task, l, true),
              })),
            { name: "Remove task", run: () => remove(task) },
          ];
          return (
            <div
              key={task.id}
              className="taskCard"
              data-dragging={drag?.id === task.id}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                const popup = event.currentTarget.querySelector<HTMLElement>(
                  ".shedPop:popover-open",
                );
                if (!popup) return;
                event.preventDefault();
                event.stopPropagation();
                popup.hidePopover();
                event.currentTarget
                  .querySelector<HTMLButtonElement>(".boardItem")
                  ?.focus();
              }}
              onContextMenu={(e) => menu(e, actions)}
            >
              <button
                type="button"
                className="boardItem"
                draggable
                data-task={task.id}
                tabIndex={offset === 0 ? 0 : -1}
                aria-keyshortcuts="Shift+F10 Shift+ArrowLeft Shift+ArrowRight"
                aria-label={task.title}
                aria-description={[
                  lane,
                  task.creator,
                  task.branch,
                  task.attachments.length &&
                    task.attachments.length + " attachments",
                  Number.isFinite(+updated) && date.format(updated),
                ]
                  .filter(Boolean)
                  .join(", ")}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey) return;
                  const { key, shiftKey } = event;
                  const step =
                    key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
                  if (step) {
                    if (shiftKey) {
                      const destination = lanes[index + step];
                      if (destination && !event.repeat)
                        move(task, destination, true);
                    } else {
                      let next = index + step;
                      while (groups[next] && !groups[next].length) next += step;
                      if (groups[next]) focusLane(next, offset);
                    }
                  } else if (shiftKey && key === "F10") {
                    const parent = event.currentTarget.parentElement;
                    parent
                      ?.querySelector<HTMLButtonElement>(".taskMenu")
                      ?.click();
                    parent
                      ?.querySelector<HTMLButtonElement>(".shedPop button")
                      ?.focus();
                  } else if (
                    !shiftKey &&
                    (key === "ArrowUp" || key === "ArrowDown")
                  ) {
                    const step = key === "ArrowDown" ? 1 : -1;
                    if (list) {
                      const items = cards();
                      items[items.indexOf(event.currentTarget) + step]?.focus();
                    } else focusLane(index, Math.max(0, offset + step));
                  } else if (!shiftKey && (key === "Home" || key === "End")) {
                    focusLane(index, key === "Home" ? 0 : tasks.length - 1);
                  } else return;
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onDragStart={(e) => {
                  e.dataTransfer.setData(mime, task.id);
                  e.dataTransfer.effectAllowed = "move";
                  setDrag({ ...task });
                }}
                onDragEnd={reset}
                onClick={() => edit(task)}
              >
                {cover && (
                  <div className="taskCover">
                    <PreviewImage item={cover} />
                  </div>
                )}
                <strong>{task.title}</strong>
                {!compact && body && <span className="taskBlurb">{body}</span>}
                <small className="taskLinks">
                  {task.creator && (
                    <span title="Created by">{task.creator}</span>
                  )}{" "}
                  {task.branch && !task.thread && (
                    <span title={task.branch}>{task.branch}</span>
                  )}
                  {task.attachments.length > 0 && (
                    <span title="Attachments">
                      <Paperclip />
                      {task.attachments.length}
                    </span>
                  )}
                  {Number.isFinite(updated.valueOf()) && (
                    <time
                      dateTime={updated.toISOString()}
                      title={"Last updated " + updated.toLocaleString()}
                    >
                      {date.format(updated)}
                    </time>
                  )}
                </small>
              </button>
              {task.thread && (
                <button
                  className="taskContinue"
                  tabIndex={-1}
                  aria-label={"Continue work on " + task.title}
                  title={"Continue work on " + task.title}
                  onClick={() => start(task)}
                >
                  <span>
                    {task.branch ? "Chat / " + task.branch : "Open chat"}
                  </span>
                  <svg
                    aria-hidden
                    viewBox="0 0 16 16"
                    stroke="currentColor"
                    fill="none"
                    strokeWidth="1.6"
                  >
                    <path d="M2 8h11m-5-5 5 5-5 5" />
                  </svg>
                </button>
              )}
              <Pop
                cls="taskMenu"
                tabIndex={-1}
                title={"Task actions for " + task.title}
                label={<Ellipsis />}
              >
                {(close) =>
                  actions.map((action) => (
                    <button
                      key={action.name}
                      onClick={() => {
                        close();
                        action.run();
                      }}
                    >
                      {"laneIndex" in action && (
                        <Marker index={action.laneIndex} />
                      )}
                      {action.name}
                    </button>
                  ))
                }
              </Pop>
            </div>
          );
        });
      }),
    [rows, scope, compact, list, ws, menu, edit, start, focusSearch, drag],
  );
  useLayoutEffect(() => {
    for (const lane of board.current?.querySelectorAll("section") ?? []) {
      const active =
        lane.querySelector<HTMLElement>(".taskCard:focus-within") ??
        lane.querySelector<HTMLElement>(".taskCard");
      for (const row of lane.querySelectorAll<HTMLElement>(".taskCard"))
        mark(row, row === active);
    }
  }, [rendered]);
  return (
    <>
      {!!rows.length && (
        <div className="boardTools row">
          <Pop title="Jump to stage" cls="jumpLane" label="Stage">
            {(close) =>
              lanes.map((lane, index) => (
                <button
                  key={lane}
                  onClick={() => {
                    close();
                    focusLane(index);
                  }}
                >
                  <Marker index={index} />
                  {lane}
                  <small>{groups[index].length}</small>
                </button>
              ))
            }
          </Pop>
          {branches.length > 0 && (
            <Pop
              title="Filter tasks by workspace"
              cls="branchScope"
              label={<span>{scope || "All workspaces"}</span>}
            >
              {(close) =>
                ["", ...branches].map((branch) => (
                  <button
                    key={branch}
                    aria-pressed={scope === branch}
                    onClick={() => {
                      close();
                      setFilter(branch);
                    }}
                  >
                    {branch || "All workspaces"}
                  </button>
                ))
              }
            </Pop>
          )}
          <small className="boardKeys">
            Arrow keys to browse. Shift + left or right to move.
          </small>
          <div className="grow" />
          <button
            className="density"
            aria-pressed={compact}
            title="Compact tasks"
            onClick={() => {
              localStorage.setItem("taskCompact", String(!compact));
              density(!compact);
            }}
          >
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M1 3h14M1 8h14M1 13h14" />
            </svg>
            Compact
          </button>
        </div>
      )}
      <div
        data-compact={compact}
        ref={board}
        onFocusCapture={(e) => {
          const row = e.target.closest<HTMLElement>(".taskCard");
          if (!row) return;
          const previous = row.parentElement?.querySelector<HTMLElement>(
            '.taskCard:has(.boardItem[tabindex="0"])',
          );
          if (previous && previous !== row) mark(previous, false);
          mark(row, true);
        }}
        className={"grow board taskBoard" + (list ? " listBoard" : "")}
        aria-label={list ? "Task list" : "Task board"}
      >
        <span className="taskAnnouncement" role="status">
          {status}
        </span>
        {lanes.map((lane, index) => {
          const tasks = groups[index];
          return (
            <section
              key={lane}
              aria-label={lane}
              data-stage={index}
              data-over={over === lane}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes(mime)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                highlight(lane);
                if (!list && board.current) {
                  const { left, right } = board.current.getBoundingClientRect();
                  if (event.clientX - left < 44) board.current.scrollLeft -= 32;
                  else if (right - event.clientX < 44)
                    board.current.scrollLeft += 32;
                }
              }}
              onDragLeave={(e) => {
                if (!(
                  e.relatedTarget instanceof Node &&
                  e.currentTarget.contains(e.relatedTarget)
                ))
                  highlight(undefined);
              }}
              onDrop={(event) => {
                if (!event.dataTransfer.types.includes(mime)) return;
                event.preventDefault();
                event.stopPropagation();
                const task = rows.find(
                  (item) => item.id === event.dataTransfer.getData(mime),
                );
                if (task) move(task, lane);
                reset();
              }}
            >
              <header className="row">
                <Marker index={index} />
                <strong>{lane}</strong>
                <small>{tasks.length}</small>
                <div className="grow" />
                <button title={"Add to " + lane} onClick={() => create(lane)}>
                  <Plus />
                </button>
              </header>
              {rendered[index]}
              <button
                className={"laneCreate" + (!tasks.length ? " vacant" : "")}
                onClick={() => create(lane)}
              >
                <Plus />{" "}
                {!tasks.length && index === 0 && !rows.length && !filtered
                  ? "Create your first task"
                  : "Add task"}
              </button>
            </section>
          );
        })}
      </div>
      {!list && drag && (
        <div
          className="taskTrash row"
          data-over={over === "trash"}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(mime)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            highlight("trash");
          }}
          onDragLeave={() => highlight(undefined)}
          onDrop={(event) => {
            if (event.dataTransfer.getData(mime) !== drag.id) return;
            event.preventDefault();
            event.stopPropagation();
            reset();
            void remove(drag);
          }}
        >
          <Trash2 aria-hidden />
          Remove task
        </div>
      )}
    </>
  );
}
