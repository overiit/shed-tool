import { useContext, useRef, useState } from "react";
import { ArrowRight, Ellipsis, GitBranch, Paperclip, Plus } from "lucide-react";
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

export function TaskBoard({
  rows,
  ws,
  list,
  create,
  edit,
  start,
  filtered,
  focusSearch,
}: {
  rows: Entry[];
  ws: Workspace;
  list: boolean;
  filtered: boolean;
  focusSearch: () => void;
  create: (stage: string) => void;
  edit: (task: Entry) => void;
  start: (task: Entry) => void;
}) {
  const menu = useContext(RightClick);
  const board = useRef<HTMLDivElement>(null);
  const [drag, dragging] = useState<string>();
  const [over, highlight] = useState<string>();
  const [status, announce] = useState("");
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
    dragging(undefined);
    highlight(undefined);
  };
  return (
    <div
      ref={board}
      className={"grow board taskBoard" + (list ? " listBoard" : "")}
      aria-label={list ? "Task list" : "Task board"}
    >
      <span className="taskAnnouncement" role="status">
        {status}
      </span>
      {lanes.map((lane, index) => {
        const tasks = rows.filter((row) => stage(row) === lane);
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
              <i aria-hidden />
              <strong>{lane}</strong>
              <small>{tasks.length}</small>
              <div className="grow" />
              <button title={"Add to " + lane} onClick={() => create(lane)}>
                <Plus />
              </button>
            </header>
            {tasks.map((task) => {
              const body = summary(task.body);
              const updated = new Date(task.updated);
              const cover = task.attachments.find(
                (item) => kind(item) === "Image",
              );
              const actions = [
                { name: "Edit task", run: () => edit(task) },
                {
                  name: task.thread
                    ? "Continue work"
                    : "Start in new workspace",
                  run: () => start(task),
                },
                ...lanes
                  .filter((l) => l !== lane)
                  .map((l) => ({
                    name: "Move to " + l,
                    run: () => move(task, l, true),
                  })),
                {
                  name: "Remove task",
                  run: async () => {
                    if (await confirmRemoveTask())
                      ws.edit({ ...task, deleted: true });
                  },
                },
              ];
              return (
                <div
                  key={task.id}
                  className="taskCard"
                  data-dragging={drag === task.id}
                  onContextMenu={(e) => menu(e, actions)}
                >
                  <button
                    type="button"
                    className="boardItem"
                    draggable
                    data-task={task.id}
                    aria-label={task.title}
                    aria-description="Open to edit. Shift and left or right arrow move between stages."
                    onKeyDown={(event) => {
                      if (
                        !event.shiftKey ||
                        !["ArrowLeft", "ArrowRight"].includes(event.key)
                      )
                        return;
                      event.preventDefault();
                      event.stopPropagation();
                      const destination =
                        lanes[index + (event.key === "ArrowLeft" ? -1 : 1)];
                      if (destination) move(task, destination, true);
                    }}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(mime, task.id);
                      e.dataTransfer.effectAllowed = "move";
                      dragging(task.id);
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
                    {body && <span className="taskBlurb">{body}</span>}
                    <small className="taskLinks">
                      {task.creator && (
                        <span title="Created by">{task.creator}</span>
                      )}{" "}
                      {task.branch && (
                        <span title={task.branch}>
                          <GitBranch />
                          {task.branch}
                        </span>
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
                  <Pop
                    cls="taskMenu"
                    title={"Task actions for " + task.title}
                    label={<Ellipsis />}
                  >
                    {(close) =>
                      actions.map((action, i) => (
                        <button
                          key={action.name}
                          onClick={() => {
                            close();
                            action.run();
                          }}
                        >
                          {i === 1 && <ArrowRight />}
                          {action.name}
                        </button>
                      ))
                    }
                  </Pop>
                </div>
              );
            })}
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
  );
}
