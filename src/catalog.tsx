import { useEffect, useState } from "react";
import { confirmAction } from "./confirm";
import {
  Paperclip,
  Plus,
  Clipboard,
  Search,
  Star,
  GitBranch,
  BookOpen,
} from "lucide-react";
import { Blocks } from "./blocks";
import { Modal, Chips } from "./ui";
import { entry, lanes, type Entry, type Place } from "./state";
import { call, git, type Commit, type Repo } from "./native";
import { localFile } from "./files";
import { searchText } from "./search";
import type { Attachment } from "./media";
import type { Workspace } from "./session";
type Props = {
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
  ws,
  row,
  save,
  preview,
  start,
  close,
}: {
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
  const submit = (archive = false) => {
    const updated = { ...draft, attachments: items, deleted: archive };
    save(updated, removed);
    return updated;
  };
  return (
    <Modal
      title={draft.type === "task" ? "Task" : "Project doc"}
      close={() => dismissEditor(dirty, close)}
      wide
    >
      <form
        className="editor"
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
          placeholder="Title"
          onChange={(e) => D({ ...draft, title: e.target.value })}
        />
        {draft.type === "task" && (
          <select
            value={draft.stage}
            aria-label="Status"
            onChange={(e) => D({ ...draft, stage: e.target.value })}
          >
            {lanes.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        )}
        <Blocks
          label="Description"
          value={draft.body}
          change={(body) => D((d) => ({ ...d, body }))}
          files={(files) =>
            D((d) => ({
              ...d,
              attachments: [...d.attachments, ...files.map(localFile)],
            }))
          }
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
        <footer className="row">
          <small className="grow">Type / to add a block</small>
          {!stale && ws.p.entries.includes(row) && (
            <button
              type="button"
              onClick={async () => {
                if (await confirmAction("Archive " + row.title + "?"))
                  submit(true);
              }}
            >
              Archive
            </button>
          )}
          {draft.type === "task" && (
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
  organize,
  ws,
  open,
  choose,
  preview,
  attach,
  task,
  focus,
  capture,
}: { task: boolean; focus?: string; capture: () => void } & Props) {
  const [q, Q] = useState(""),
    [edit, E] = useState<Entry>(),
    [list, L] = useState(false),
    [selected, S] = useState(focus);
  const rows = ws.p.entries
    .filter(
      (e) =>
        !e.deleted &&
        e.type === (task ? "task" : "doc") &&
        searchText(e.title + " " + e.body, q),
    )
    .sort((a, b) => b.updated - a.updated);
  const current = rows.find((x) => x.id === selected) || rows[0];
  useEffect(() => {
    S(focus);
    if (task && focus) E(rows.find((e) => e.id === focus));
  }, [focus, task]);
  function create(stage = lanes[0]) {
    E({ ...entry(task ? "task" : "doc", ""), stage });
  }
  return (
    <section className="catalog flexcol grow">
      <header className="row">
        <h2>{task ? "Tasks" : "Project docs"}</h2>
        <div className="grow" />
        {task && (
          <>
            <button onClick={organize}>Organize in chat</button>
            <button onClick={() => L(!list)}>{list ? "Board" : "List"}</button>
            <button onClick={capture}>
              <Clipboard />
              Capture
            </button>
          </>
        )}
        <button className="primary" onClick={() => create()}>
          <Plus />
          {task ? "New task" : "New doc"}
        </button>
      </header>
      <label className="searchWell row">
        <Search />
        <input
          placeholder={task ? "Find a task" : "Search documents"}
          value={q}
          onChange={(e) => Q(e.target.value)}
        />
      </label>
      {task ? (
        <div className={"grow board " + (list ? "listBoard" : "")}>
          {lanes.map((lane) => {
            const subset = rows.filter((e) => (e.stage || lanes[0]) === lane);
            return (
              <section
                key={lane}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const row = rows.find(
                    (r) =>
                      r.id ===
                      e.dataTransfer.getData("application/x-shed-task"),
                  );
                  if (row) ws.edit({ ...row, stage: lane });
                }}
              >
                <header className="row">
                  <strong>{lane}</strong>
                  <small>{subset.length}</small>
                  <div className="grow" />
                  <button title={"Add to " + lane} onClick={() => create(lane)}>
                    <Plus />
                  </button>
                </header>
                {subset.map((row) => (
                  <button
                    draggable
                    key={row.id}
                    className="boardItem"
                    onClick={() => E(row)}
                    onDragStart={(e) =>
                      e.dataTransfer.setData("application/x-shed-task", row.id)
                    }
                  >
                    <strong>{row.title}</strong>
                    {row.body && <span>{row.body.slice(0, 100)}</span>}
                    <small>
                      {row.branch && (
                        <>
                          <GitBranch /> {row.branch}
                        </>
                      )}
                      {row.attachments.length > 0 && (
                        <>
                          <Paperclip /> {row.attachments.length}
                        </>
                      )}
                    </small>
                  </button>
                ))}
              </section>
            );
          })}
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
          {current ? (
            <article>
              <div className="row">
                <button onClick={() => E(current)}>Edit</button>
                <button
                  onClick={() => {
                    attach(
                      localFile(
                        new File([current.body], current.title + ".md"),
                      ),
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
          ) : (
            <p>
              Add shared design decisions, rules and lessons here. Active
              documents are included in each agent request.
            </p>
          )}
        </div>
      )}
      {edit && (
        <Editor
          key={edit.id}
          close={() => E(undefined)}
          start={(row) => (row.thread ? open(row) : choose(row))}
          row={edit}
          ws={ws}
          preview={preview}
          save={(e, removed) => {
            ws.edit(e, removed);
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
  const rows: { type: string; name: string; go: () => void }[] = [];
  function add(type: string, name: string, go: () => void) {
    if (searchText(name, q)) rows.push({ type, name, go });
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
    add("Go to", page, () => jump({ ...place, shelf: null, page }));
  for (const w of repo.worktrees)
    add("Workspace", w.branch || w.path, () =>
      jump({ root: w.path, page: "Chat", thread: "" }),
    );
  for (const e of ws.p.entries.filter((e) => !e.deleted)) {
    if (e.type === "task" || e.type === "doc")
      add(e.type, e.title + " " + e.body, () =>
        jump({
          ...place,
          shelf: null,
          page: e.type === "task" ? "Tasks" : "Docs",
          item: e.id,
        }),
      );
    if (e.type === "license" && e.path)
      add("License", e.path + " " + e.body, () => compare(e.path!));
  }
  for (const chat of ws.p.chats) {
    const tree = repo.worktrees.find((t) => t.branch === chat.branch);
    const go = (item?: string) => {
      chat.closed = false;
      jump({
        page: "Chat",
        root: tree?.path || place.root,
        thread: chat.id,
        item,
      });
    };
    add("Chat", chat.title, () => go());
    for (const m of ws.p.messages.filter((x) => x.thread === chat.id))
      add(m.author, m.text, () => go(m.parent || m.id));
  }
  for (const commit of commits)
    add("Commit", commit.message + " " + commit.author + " " + commit.id, () =>
      jump({ ...place, shelf: null, page: "Branches", item: commit.id }),
    );
  for (const file of files)
    add("File", file.source || file.name, () => show(file));
  const saved = ws.p.searches.includes(q);
  return (
    <>
      <div className="row">
        <input
          autoFocus
          placeholder="Search pages, files, tasks, docs, chat or commits"
          value={q}
          onChange={(e) => {
            Q(e.target.value);
            C(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") rows[cursor]?.go();
            if (e.key.startsWith("Arrow")) {
              const delta =
                e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
              if (delta) {
                e.preventDefault();
                const n = Math.max(
                  0,
                  Math.min(cursor + delta, Math.min(149, rows.length - 1)),
                );
                C(n);
                document
                  .getElementById("match-" + n)
                  ?.scrollIntoView({ block: "nearest" });
              }
            }
          }}
        />
        <button
          title="Save search"
          disabled={!q.trim()}
          aria-pressed={saved}
          onClick={() => {
            ws.p.searches = saved
              ? ws.p.searches.filter((s) => s !== q)
              : [q, ...ws.p.searches];
            ws.save();
          }}
        >
          <Star />
        </button>
      </div>
      <div className="row wrap">
        {ws.p.searches.map((s) => (
          <button
            key={s}
            onClick={() => {
              Q(s);
              C(0);
            }}
          >
            <Star />
            {s}
          </button>
        ))}
      </div>
      <div className="matches">
        {!rows.length && <p>No results</p>}
        {rows.slice(0, 150).map((r, i) => (
          <button
            key={i}
            id={"match-" + i}
            aria-pressed={i === cursor}
            onClick={r.go}
          >
            <small>{r.type}</small>
            <span>{r.name}</span>
          </button>
        ))}
      </div>
    </>
  );
}
