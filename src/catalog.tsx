import { IdeaReview } from "./IdeaReview";
import { available, linked, duplicate, usable, competing } from "./idea-review";
import { TaskBoard, confirmRemoveTask } from "./TaskBoard";
import {
  proposed,
  dismissed,
  inPool,
  investigationChat,
} from "./investigation";
import { SuggestionPool, PoolTools } from "./SuggestionPool";
import { RepoFiles, matchesFile, localFile, addFiles, fileDrop } from "./files";
import { useMetadata, assetId, labels } from "./asset-meta";
import { kind, PreviewImage } from "./media";
import { useContext, useMemo, useEffect, useState, useRef } from "react";
import { confirmAction } from "./confirm";
import { List, Plus, Columns3, Search, Star, X, BookOpen } from "lucide-react";
import { Blocks } from "./blocks";
import { Modal, Chips } from "./ui";
import { entry, lanes, type Entry, type Place } from "./state";
import { call, git, type Commit, type Repo } from "./native";
import { searchText } from "./search";
import type { Attachment } from "./media";
import type { Workspace } from "./session";
type Props = {
  useReference: (row: Entry, item: Attachment) => void;
  investigate: (item?: Entry, resume?: string) => void;
  organize: () => void;
  ws: Workspace;
  repo: Repo;
  open: (x: Entry) => void;
  choose: (x: Entry) => void;
  preview: (a: Attachment) => void;
  attach: (a: Attachment) => void;
};
async function dismissEditor(dirty: boolean, close: () => void) {
  if (
    !dirty ||
    (await confirmAction("Discard unsaved changes? Cancel to keep editing."))
  )
    close();
}
function Editor({
  investigate,
  ws,
  row,
  save,
  preview,
  start,
  close,
}: {
  investigate: Props["investigate"];
  close: () => void;
  start: (x: Entry) => void;
  ws: Workspace;
  row: Entry;
  save: (e: Entry, removed: ReadonlySet<Attachment>) => void;
  preview: Props["preview"];
}) {
  const [original] = useState(() => ws.entryDraft(row));
  const [draft, D] = useState(original);
  const [removed, remove] = useState(new Set<Attachment>());
  const stale =
    draft.revision !== row.revision || draft.updated !== row.updated;
  const items = Array.from(
    new Set([...(stale ? [] : row.attachments), ...draft.attachments]),
  ).filter((a) => !removed.has(a));
  const related = competing(ws.p, row);
  const sources = [
    row,
    ...ws.p.entries.filter((e) => row.ideaIds?.includes(e.id) && inPool(e)),
  ].filter((e) => e.investigation && usable(ws.p, e));
  const exists =
    inPool(draft) &&
    (duplicate(ws.p, draft) ||
      available(ws.p).find(
        (task) => !inPool(task) && task.ideaIds?.includes(draft.id),
      ));
  const pending = ws.missingCount(stale ? draft : row);
  const overLimit = items.length + pending > 128;
  const dirty =
    draft.title !== original.title ||
    draft.body !== original.body ||
    draft.stage !== original.stage ||
    items.some(
      (a) => !row.attachments.includes(a) && !original.attachments.includes(a),
    ) ||
    [...removed].some(
      (a) => original.attachments.includes(a) || row.attachments.includes(a),
    );
  const addAttachments = (files: Attachment[]) =>
    D((current) => {
      const attachments = current.attachments.filter((a) => !removed.has(a));
      return addFiles(attachments, ...files)
        ? { ...current, attachments }
        : current;
    });
  const drops = fileDrop(addAttachments);
  const submit = (archive = false, stage = draft.stage) => {
    const updated = { ...draft, stage, attachments: items, deleted: archive };
    save(updated, removed);
    return updated;
  };
  return (
    <Modal
      title={
        inPool(draft)
          ? "Suggestion"
          : draft.type === "task"
            ? "Task"
            : "Project doc"
      }
      close={() => dismissEditor(dirty, close)}
      wide
    >
      <form
        className={draft.type === "task" ? "editor taskEdit" : "editor"}
        onDragOver={drops.onDragOver}
        onDragLeave={drops.onDragLeave}
        onDropCapture={drops.onDrop}
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.title.trim() && !overLimit) submit();
        }}
      >
        {stale && (
          <p role="status">
            A newer version arrived. Save a separate copy to keep both versions.
          </p>
        )}
        <input
          autoFocus
          aria-label="Title"
          value={draft.title}
          placeholder={
            draft.type === "task" ? "What needs doing?" : "Document title"
          }
          onChange={(e) => D({ ...draft, title: e.target.value })}
        />
        {draft.type === "task" && !inPool(draft) && (
          <div className="taskStates row" role="group" aria-label="Status">
            {lanes.map((l, i) => (
              <button
                type="button"
                key={l}
                aria-pressed={(draft.stage || lanes[0]) === l}
                onClick={() => D({ ...draft, stage: l })}
              >
                <i data-stage={i} />
                {l}
              </button>
            ))}
          </div>
        )}
        <div className="editContent">
          <Blocks
            label="Description"
            value={draft.body}
            change={(body) => D((d) => ({ ...d, body }))}
            files={(files) => addAttachments(files.map(localFile))}
          />
          {pending > 0 && (
            <small>
              {pending} shared attachments are unavailable locally. Saving keeps
              them on the server.
            </small>
          )}
          {overLimit && (
            <p role="alert">
              Remove extra files to stay within the 128 attachment limit.
            </p>
          )}
          <Chips
            items={items}
            show={preview}
            remove={(i) => remove(new Set(removed).add(items[i]))}
          />
          {!!related.length && (
            <p role="status">
              Also linked to this work: {related.map((e) => e.title).join(", ")}
              . Check the other tasks before starting.
            </p>
          )}
          {exists && (
            <small>
              Matching task: {exists.title}. Use Review &amp; combine in the
              pool to link it.
            </small>
          )}
          {!inPool(row) && !!sources.length && (
            <div className="ideaSources">
              <small>Source investigations</small>
              {sources.map((e) => (
                <button
                  type="button"
                  key={e.id}
                  disabled={!investigationChat(ws.p, e.investigation)}
                  onClick={() =>
                    dismissEditor(dirty, () => {
                      close();
                      investigate(e, e.investigation);
                    })
                  }
                >
                  {e.title}
                </button>
              ))}
            </div>
          )}
        </div>
        <footer className="row">
          <small className="grow">
            {draft.creator
              ? "Created by " +
                draft.creator +
                (draft.branch ? " / " + draft.branch : "")
              : "Type / to add a block"}
          </small>
          {!stale && ws.p.entries.includes(row) && !inPool(draft) && (
            <button
              type="button"
              onClick={async () => {
                if (
                  await (draft.type === "task"
                    ? confirmRemoveTask()
                    : confirmAction("Archive " + row.title + "?"))
                )
                  submit(true);
              }}
            >
              {draft.type === "task" ? "Remove task" : "Archive"}
            </button>
          )}
          {draft.type === "task" && !inPool(draft) && (
            <button
              type="button"
              className="outline"
              disabled={stale || overLimit || !draft.title.trim()}
              onClick={() => {
                start(submit());
              }}
            >
              {draft.thread ? "Continue work" : "Start in new workspace"}
            </button>
          )}
          {inPool(draft) && !stale && (
            <button
              type="button"
              className="outline"
              disabled={!!exists || overLimit || !draft.title.trim()}
              onClick={() => submit(false, lanes[0])}
            >
              Accept as task
            </button>
          )}
          <button
            disabled={overLimit || !draft.title.trim()}
            className="primary"
          >
            {stale ? "Save as copy" : "Save"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export function Archive({ ws }: Pick<Props, "ws">) {
  const [query, filter] = useState("");
  const items = ws.p.entries
    .filter(
      (e) =>
        e.deleted &&
        ["license", "task", "doc"].includes(e.type) &&
        searchText([e.title, e.path, e.type].join(" "), query),
    )
    .sort((a, b) => b.updated - a.updated);
  return (
    <>
      <input
        aria-label="Search archive"
        placeholder="Search archived tasks, docs and licenses"
        value={query}
        onChange={(e) => filter(e.target.value)}
      />
      {items.length === 0 && (
        <p>{query ? "No matches." : "No archived items."}</p>
      )}
      {items.map((item) => (
        <div key={item.id} className="row">
          <div className="grow">
            <strong>{item.title}</strong>
            <br />
            <small>
              {item.type} /{" "}
              {item.path || new Date(item.updated).toLocaleDateString()}
            </small>
          </div>
          <button
            onClick={() => {
              ws.edit({ ...item, deleted: false });
              ws.notify(item.title + " restored");
            }}
          >
            Restore
          </button>
        </div>
      ))}
    </>
  );
}
export function Catalog({
  useReference,
  repo,
  investigate,
  organize,
  ws,
  open,
  choose,
  preview,
  attach,
  task,
  focus,
}: { task: boolean; focus?: string } & Props) {
  const [q, Q] = useState(""),
    [edit, E] = useState<Entry>(),
    [selected, S] = useState(focus);
  const [boardFilter, filterBoard] = useState("");
  const list = ws.p.taskView === "list";
  const pool = task && ws.p.taskView === "suggestions";
  const [past, setPast] = useState(false);
  const [scope, setScope] = useState("");
  const [inspect, setInspect] = useState(
    () => localStorage.getItem("shed.poolView") === "inspect",
  );
  const [review, setReview] = useState<Entry>();
  const covered = linked(ws.p);
  const count = ws.p.entries.filter(
    (e) =>
      !e.deleted && !covered.has(e.id) && inPool(e) && e.stage === proposed,
  ).length;
  const search = useRef<HTMLInputElement>(null);
  function changeView(view: "board" | "list" | "suggestions") {
    if (pool !== (view === "suggestions")) Q("");
    setScope("");
    setPast(false);
    ws.p.taskView = view;
    ws.save();
  }
  const rows = ws.p.entries
    .filter(
      (e) =>
        !e.deleted &&
        e.type === (task ? "task" : "doc") &&
        (pool
          ? !covered.has(e.id) && e.stage === (past ? dismissed : proposed)
          : !inPool(e)) &&
        searchText(
          [
            e.title,
            e.body,
            e.stage,
            e.branch,
            ...e.attachments.map((a) => a.name),
          ].join(" "),
          q,
          {
            title: e.title,
            stage: e.stage ?? (task ? lanes[0] : undefined),
            branch: e.branch,
            file: e.attachments.map((a) => a.name).join(" "),
          },
        ),
    )
    .sort((a, b) => b.updated - a.updated);
  const finished = rows.filter((row) => row.stage === "Done").length;
  const current = rows.find((x) => x.id === selected) || rows[0];
  useEffect(() => {
    S(focus);
    if (task && focus?.startsWith("pool:")) {
      changeView("suggestions");
      setScope(focus.slice(5));
    } else if (task && focus?.startsWith("new:")) {
      if (pool) changeView("board");
      create();
    } else if (task && focus) {
      const target =
        (covered.has(focus) &&
          available(ws.p).find(
            (e) => !inPool(e) && e.ideaIds?.includes(focus),
          )) ||
        ws.p.entries.find(
          (e) => e.id === focus && !e.deleted && e.type === "task",
        );
      if (target) {
        if (inPool(target) !== pool) changeView(pool ? "board" : "suggestions");
        setPast(target.stage === dismissed);
        E(target);
      }
    }
  }, [focus, task]);
  function create(stage = lanes[0]) {
    E({ ...entry(task ? "task" : "doc", ""), stage });
  }
  return (
    <section className={"catalog flexcol grow" + (task ? " taskPage" : "")}>
      <header className="row">
        <h2>{task ? "Tasks" : "Project docs"}</h2>
        {task && !pool && !!rows.length && (
          <small className="taskProgress">
            <progress value={finished} max={rows.length} />
            {finished} of {rows.length} done
          </small>
        )}
        <div className="grow" />
        {task && (
          <div className="row taskSwitch" role="group" aria-label="Task view">
            <button
              aria-pressed={!list && !pool}
              onClick={() => changeView("board")}
            >
              <Columns3 />
              Board
            </button>
            <button aria-pressed={list} onClick={() => changeView("list")}>
              <List />
              List
            </button>
            <button
              aria-label="Suggestion pool"
              aria-pressed={pool}
              onClick={() => changeView("suggestions")}
            >
              Suggestion pool {count > 0 && <small>{count}</small>}
            </button>
          </div>
        )}
        {pool ? (
          <button className="primary" onClick={() => investigate()}>
            <Search />
            Investigate
          </button>
        ) : (
          <button className="primary" onClick={() => create()}>
            <Plus />
            {task ? "New task" : "New doc"}
          </button>
        )}
      </header>
      <div className="row catalogFilters">
        <div className="searchWell row grow">
          <Search />
          <input
            ref={search}
            aria-label={
              pool
                ? "Find a suggestion"
                : task
                  ? "Find a task"
                  : "Search documents"
            }
            placeholder={
              pool
                ? "Find a suggestion"
                : task
                  ? "Find a task, stage:review, branch:main"
                  : "Search documents, title:guide, file:png"
            }
            value={q}
            onChange={(e) => Q(e.target.value)}
          />
          {q && (
            <button title="Clear search" onClick={() => Q("")}>
              <X />
            </button>
          )}
        </div>
        {pool && (
          <PoolTools
            ws={ws}
            rows={rows}
            past={past}
            setPast={setPast}
            scope={scope}
            setScope={setScope}
            inspect={inspect}
            setInspect={setInspect}
          />
        )}
        {task && !pool && (
          <button className="outline" onClick={() => investigate()}>
            Investigate
          </button>
        )}
        {task && !pool && (
          <button
            className="outline"
            disabled={!rows.length || finished === rows.length}
            onClick={organize}
          >
            Organize in chat
          </button>
        )}
      </div>
      {pool ? (
        <SuggestionPool
          useReference={useReference}
          review={setReview}
          key={JSON.stringify([q, scope, past, inspect])}
          ws={ws}
          inspect={inspect}
          rows={scope ? rows.filter((e) => e.investigation === scope) : rows}
          investigate={investigate}
          past={past}
          scope={scope}
          clear={() => {
            setScope("");
            Q("");
          }}
          searched={!!q.trim()}
          edit={(row) =>
            E(
              inPool(row) && covered.has(row.id)
                ? available(ws.p).find(
                    (e) => !inPool(e) && e.ideaIds?.includes(row.id),
                  )
                : row,
            )
          }
          preview={preview}
        />
      ) : !rows.length && q.trim() ? (
        <div className="catalogBlank">
          <strong>
            {task ? "No matching tasks" : "No matching documents"}
          </strong>
          <button className="outline" onClick={() => Q("")}>
            Clear search
          </button>
        </div>
      ) : task ? (
        <TaskBoard
          filter={boardFilter}
          setFilter={filterBoard}
          focusSearch={() => search.current?.focus()}
          ws={ws}
          rows={rows}
          filtered={!!q.trim()}
          list={list}
          create={create}
          edit={E}
          start={(row) => (row.thread ? open(row) : choose(row))}
        />
      ) : !current ? (
        <div className="catalogBlank">
          <BookOpen />
          <strong>Project docs</strong>
          <p>
            Write down design decisions, rules and lessons for your team. Agents
            use these documents as context in every chat.
          </p>
          <button className="outline" onClick={() => create()}>
            <Plus />
            Create your first document
          </button>
        </div>
      ) : (
        <div className="docsGrid grow">
          <nav>
            {rows.map((e) => (
              <button
                key={e.id}
                aria-pressed={e === current}
                onClick={() => S(e.id)}
              >
                <BookOpen />
                {e.title}
              </button>
            ))}
          </nav>
          <article>
            <div className="row">
              <button onClick={() => E(current)}>Edit</button>
              <button
                onClick={() => {
                  attach(
                    localFile(new File([current.body], current.title + ".md")),
                  );
                  current.attachments.forEach(attach);
                }}
              >
                Attach to chat
              </button>
            </div>
            <h1>{current.title}</h1>
            <Blocks value={current.body} label="Document" />
            <Chips items={current.attachments} show={preview} />
          </article>
        </div>
      )}
      {review && (
        <IdeaReview
          ws={ws}
          row={review}
          repo={repo}
          close={() => setReview(undefined)}
          preview={preview}
        />
      )}
      {edit && (
        <Editor
          investigate={investigate}
          key={edit.id}
          close={() => E(undefined)}
          start={(row) => (row.thread ? open(row) : choose(row))}
          row={edit}
          ws={ws}
          preview={preview}
          save={(e, removed) => {
            if (
              task &&
              (boardFilter || q) &&
              !ws.p.entries.some((row) => row.id === e.id)
            ) {
              filterBoard("");
              Q("");
              ws.notify?.("Cleared filters to show the new task.");
            }
            if (!ws.edit(e, removed)) return;
            S(e.id);
            E(undefined);
          }}
        />
      )}
    </section>
  );
}
export function Inspector({
  ws,
  repo,
  item,
  compare,
  show,
}: {
  ws: Workspace;
  repo: Repo;
  item: Attachment;
  compare: () => void;
  show: (path: string) => void;
}) {
  const [data, D] = useState<{
      uses: string[];
      usedBy: string[];
      licenses: string[];
      scanned: number;
      limited: boolean;
      incomplete?: boolean;
    }>(),
    [edit, E] = useState<Entry>();
  const path = item.source;
  const [selectedLicense, selectLicense] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const records = ws.p.entries.filter(
    (e) => !e.deleted && e.type === "license" && e.path === path,
  );
  const doc = records.find((e) => e.id === selectedLicense) || records[0];
  useEffect(() => {
    let active = true;
    if (path && !item.file)
      call("assets", repo.root, "related", { path })
        .then((d) => {
          if (active) D(d);
        })
        .catch((e) => ws.notify(String(e)));
    return () => {
      active = false;
    };
  }, [path]);
  if (!path || item.file) return null;
  return (
    <div className="inspector">
      <button onClick={compare}>Compare versions</button>
      {data ? (
        <>
          {data.incomplete && (
            <p role="status">
              Dependencies incomplete. Some linked paths could not be read or
              matched to project files.
            </p>
          )}
          {[
            ["Used by", data.usedBy],
            ["Uses", data.uses],
            ["Possible license files", data.licenses],
          ].map(([label, rows]) => (
            <details key={String(label)}>
              <summary>
                {label} ({rows.length})
              </summary>
              {(rows as string[]).map((row) => (
                <button key={row} onClick={() => show(row)}>
                  {row}
                </button>
              ))}
            </details>
          ))}
          <small>
            Path and UID references in {data.scanned} text files.{" "}
            {data.limited && "Scan limit reached. "}Check runtime and binary
            references separately.
          </small>
        </>
      ) : (
        <small>Finding dependencies...</small>
      )}
      <h3>Asset license</h3>
      {records.length > 1 && (
        <>
          <small>Multiple records. Review each before using this asset.</small>
          <select
            aria-label="License record"
            value={doc.id}
            onChange={(e) => selectLicense(e.target.value)}
          >
            {records.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title} / {new Date(e.updated).toLocaleString()}
              </option>
            ))}
          </select>
        </>
      )}
      <div className="prose">{doc?.body || "Unverified"}</div>
      <button
        onClick={() => {
          setDirty(false);
          E({ ...(doc || entry("license", item.name)) });
        }}
      >
        Document license
      </button>
      {edit && (
        <Modal
          title="Asset license"
          close={() => dismissEditor(dirty, () => E(undefined))}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ws.edit({
                ...edit,
                path,
                body: String(new FormData(e.currentTarget).get("body")),
              });
              E(undefined);
            }}
          >
            <strong>{path}</strong>
            <textarea
              name="body"
              rows={10}
              onChange={(e) =>
                setDirty(e.currentTarget.value !== e.currentTarget.defaultValue)
              }
              defaultValue={
                edit.body ||
                "Creator: \nSource: \nLicense and version: \nAttribution: \nCommercial use: unverified\nEvidence: "
              }
            />
            <div className="row">
              <button className="primary">Save record</button>
              {doc && (
                <button
                  type="button"
                  onClick={async () => {
                    if (await confirmAction("Archive this license record?")) {
                      ws.edit({ ...edit, deleted: true });
                      E(undefined);
                    }
                  }}
                >
                  Archive
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
export function Universal({
  ws,
  repo,
  files,
  jump,
  show,
  place,
  compare,
}: {
  ws: Workspace;
  repo: Repo;
  files: Attachment[];
  jump: (p: Place) => void;
  show: (a: Attachment) => void;
  place: Place;
  compare: (path: string, rev?: string) => void;
}) {
  const [q, Q] = useState(""),
    [cursor, C] = useState(0),
    [commits, H] = useState<Commit[]>([]);
  useEffect(() => {
    git(repo.root, "history", { all: true, limit: 500 })
      .then(H)
      .catch((e) => ws.notify(String(e)));
  }, [repo.root]);
  const [scope, setScope] = useState("All");
  const metadata = useMetadata(useContext(RepoFiles).scope || "").data;
  const filter = q.match(
    /(?:^|\s)in:(files|tasks|docs|messages|chats|commits|workspaces|pages|licenses)\b/i,
  );
  const category = filter
    ? filter[1].slice(0, 1).toUpperCase() + filter[1].slice(1).toLowerCase()
    : scope;
  const query = q.replace(filter?.[0] || "", "").trim();
  type Match = {
    type: string;
    name: string;
    info: string;
    detail: string;
    file?: Attachment;
    go: () => void;
  };
  const rows: Match[] = [];
  function add(
    type: string,
    name: string,
    go: () => void,
    info = "",
    detail = "",
    file?: Attachment,
  ) {
    if (category !== "All" && category !== type) return;
    if (type === "Files" || searchText([name, info, detail].join(" "), query))
      rows.push({ type, name, info, detail, file, go });
  }
  for (const page of [
    "Chat",
    "Changes",
    "Branches",
    "Assets",
    "Tasks",
    "Docs",
    "Checkpoints",
  ])
    add(
      "Pages",
      page,
      () => jump({ ...place, shelf: null, page }),
      repo.branch,
    );
  const trees = repo.worktrees.filter((t) => !t.prunable && !t.bare);
  for (const w of trees)
    add(
      "Workspaces",
      w.branch || w.head.slice(0, 8),
      () => jump({ root: w.path, page: "Chat", thread: "" }),
      w.path,
      w.head,
    );
  for (const e of ws.p.entries.filter((e) => !e.deleted)) {
    if (e.type === "task" || e.type === "doc")
      add(
        e.type === "task" ? "Tasks" : "Docs",
        e.title,
        () =>
          jump({
            ...place,
            shelf: null,
            page: e.type === "task" ? "Tasks" : "Docs",
            item: e.id,
          }),
        [e.stage, e.branch].filter(Boolean).join(" / "),
        e.body,
        e.attachments[0],
      );
    if (e.type === "license" && e.path)
      add("Licenses", e.path, () => compare(e.path!), e.title, e.body);
  }
  const chats = new Map(ws.p.chats.map((c) => [c.id, c]));
  function openChat(c: (typeof ws.p.chats)[number], item?: string) {
    const tree = trees.find(
      (t) => (t.branch || "detached-" + t.head.slice(0, 8)) === c.branch,
    );
    jump({ page: "Chat", root: tree?.path || place.root, thread: c.id, item });
  }
  for (const c of chats.values())
    add("Chats", c.title, () => openChat(c), c.branch, c.draft);
  for (const m of ws.p.messages) {
    const c = chats.get(m.thread);
    if (c)
      add(
        "Messages",
        m.author,
        () => openChat(c, m.parent || m.id),
        c.title + " / " + c.branch,
        m.text,
        m.attachments[0],
      );
  }
  for (const commit of commits)
    add(
      "Commits",
      commit.message.split("\n")[0],
      () => jump({ ...place, shelf: null, page: "Branches", item: commit.id }),
      commit.author + " / " + commit.id,
      commit.message,
    );
  const matches = useMemo(
    () =>
      category === "All" || category === "Files"
        ? files.filter(
            (f) => !query || matchesFile(f, query, metadata.get(assetId(f))),
          )
        : [],
    [query, category, files, metadata],
  );
  for (const f of matches)
    add(
      "Files",
      f.name,
      () => show(f),
      f.source || f.name,
      labels(metadata.get(assetId(f))).join(" / "),
      f,
    );
  if (query) {
    const key = query.toLowerCase(),
      rank = (r: Match) => {
        const label = r.name.toLowerCase();
        return label === key
          ? 0
          : label.startsWith(key)
            ? 1
            : label.includes(key)
              ? 2
              : 3;
      };
    rows.sort((a, b) => rank(a) - rank(b));
  }
  const [limit, more] = useState(100);
  const index = Math.max(0, Math.min(cursor, rows.length - 1)),
    current = rows[index];
  const term =
    scope === "All" || filter ? q : "in:" + scope.toLowerCase() + " " + q;
  const saved = ws.p.searches.includes(term);
  function change(text: string, next = scope) {
    Q(text);
    C(0);
    setScope(next);
    more(100);
    document.querySelector(".paletteResults")?.scrollTo(0, 0);
  }
  return (
    <section className="palette">
      <div className="row paletteInput">
        <Search />
        <input
          autoFocus
          type="search"
          aria-label="Project search"
          placeholder="Search pages, files, tasks, docs, chat or commits"
          value={q}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") current?.go();
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const n = Math.max(
                0,
                Math.min(
                  index + (e.key === "ArrowDown" ? 1 : -1),
                  rows.length - 1,
                ),
              );
              C(n);
              if (n >= limit) more(n + 100);
              requestAnimationFrame(() =>
                document
                  .getElementById("match-" + n)
                  ?.scrollIntoView({ block: "nearest" }),
              );
            }
          }}
        />
        <button
          title="Save search"
          disabled={!term.trim()}
          aria-pressed={saved}
          onClick={() => {
            ws.p.searches = saved
              ? ws.p.searches.filter((s) => s !== term)
              : [term, ...ws.p.searches];
            ws.save();
          }}
        >
          <Star />
        </button>
      </div>
      <div className="row scopes">
        {[
          "All",
          "Files",
          "Tasks",
          "Docs",
          "Chats",
          "Messages",
          "Commits",
          "Workspaces",
          "Pages",
          "Licenses",
        ].map((s) => (
          <button
            key={s}
            aria-pressed={category === s}
            onClick={() => change(query, s)}
          >
            {s}
          </button>
        ))}
      </div>
      {!!ws.p.searches.length && (
        <div className="row scopes savedQueries">
          {ws.p.searches.map((s) => (
            <button key={s} onClick={() => change(s, "All")}>
              <Star />
              {s}
            </button>
          ))}
        </div>
      )}
      <div className="paletteGrid">
        <div
          className="paletteResults"
          onScroll={(e) => {
            const el = e.currentTarget;
            if (
              el.scrollTop + el.clientHeight > el.scrollHeight - 60 &&
              limit < rows.length
            )
              more(limit + 100);
          }}
        >
          {!rows.length && (
            <p>No results. Try a different filter or a shorter search.</p>
          )}
          {rows.slice(0, limit).map((r, i) => (
            <button
              id={"match-" + i}
              key={i}
              aria-pressed={index === i}
              onMouseMove={() => {
                if (index !== i) C(i);
              }}
              onFocus={() => C(i)}
              onClick={r.go}
            >
              <strong>{r.name}</strong>
              <small>{r.type}</small>
              <span>
                {r.type === "Messages" ? r.detail : r.info || r.detail}
              </span>
            </button>
          ))}
        </div>
        {current && (
          <section className="matchPreview">
            <small>{current.type}</small>
            <h3>{current.name}</h3>
            <small>{current.info}</small>
            {current.file && (
              <FileResult key={current.file.url} item={current.file} />
            )}
            {current.detail && <p>{current.detail.slice(0, 5500)}</p>}
            <button className="outline" onClick={current.go}>
              Open result
            </button>
          </section>
        )}
      </div>
      <footer className="row">
        <small className="grow">{rows.length} results</small>
        <small>Try in:files ext:png or tag:prop</small>
        <kbd>Enter</kbd> Open
      </footer>
    </section>
  );
}

function FileResult({ item }: { item: Attachment }) {
  const [snippet, S] = useState("");
  useEffect(() => {
    if (
      !/\.(?:gd|ts|jsx?|tsx|rs|md|txt|json|cfg|toml|tscn|tres|css|html|py|cs|cpp|shader|gdshader|yml|xml|csv|uid|tscn|tres|godot|toml|ini|cfg|rs|go|java|lua|tsx|jsx|yaml)$/i.test(
        item.name,
      )
    )
      return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        if (item.file) {
          S(await item.file.slice(0, 4096).text());
          return;
        }
        const response = await fetch(item.url, {
          signal: controller.signal,
          headers: { Range: "bytes=0-4095" },
        });
        if (!response.ok) return;
        const reader = response.body?.getReader();
        if (reader) {
          const chunk = await reader.read();
          S(new TextDecoder().decode(chunk.value?.slice(0, 4096)));
          await reader.cancel();
        }
      } catch {}
    }, 160);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [item.url]);
  return snippet ? (
    <pre>{snippet}</pre>
  ) : (
    <div className="resultMedia">
      {kind(item) === "Audio" ? (
        <audio controls src={item.url} />
      ) : kind(item) === "Video" ? (
        <video preload="metadata" controls src={item.url} />
      ) : (
        <PreviewImage item={item} />
      )}
    </div>
  );
}
