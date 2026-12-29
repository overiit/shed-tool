import { useEffect, useState } from "react";
import { BookOpenText, ListChecks, Paperclip } from "lucide-react";
import {
  blocked,
  candidate,
  imported,
  safeTitle,
  type Candidate,
} from "./local-work";
import { Preview, type Attachment } from "./media";
import { recent } from "./projects";
import type { Workspace } from "./session";
import { type Entry, storedLocalWork } from "./state";

const fileCount = (n: number) => n + (n === 1 ? " file" : " files");
export function localSource(ws: Workspace) {
  if (!ws.p.config) return;
  return recent().find(
    (ref) =>
      !ref.server &&
      ref.path === ws.key &&
      ref.id !== ws.id &&
      (ref.id === ws.key || ref.id === JSON.stringify(["local", ws.key])),
  )?.id;
}
export function ShareLocalWork({
  ws,
  projects,
  roots,
  close,
  lock,
}: {
  ws: Workspace;
  projects: Workspace[];
  roots: string[];
  close: () => void;
  lock: (value: boolean) => void;
}) {
  const source = localSource(ws);
  const [rows, setRows] = useState<Entry[]>(),
    [selected, select] = useState<Candidate[]>([]),
    [skipped, skip] = useState<Record<string, string>>({}),
    [retry, setRetry] = useState(false),
    [filter, search] = useState(""),
    [error, fail] = useState(""),
    [preview, show] = useState<Attachment>(),
    [busy, wait] = useState(false);
  const client = ws.client;
  useEffect(() => {
    let active = true;
    async function read() {
      if (!source)
        throw Error(
          "Open this folder under This computer to create a local project first.",
        );
      const local = projects.find((p) => p.id === source);
      if (
        local &&
        (local.key !== ws.key ||
          local.p.config ||
          local.p.previousLink ||
          local.p.cursorProject)
      )
        throw Error("Choose the separate local project for this checkout.");
      const entries = local ? local.p.entries : await storedLocalWork(source);
      if (!active) return;
      const choices = entries.filter(
        (row) => !row.deleted && ["task", "doc"].includes(row.type),
      );
      const reasons: Record<string, string> = {};
      for (const row of choices) {
        const reason = blocked(row, roots);
        if (reason) reasons["id:" + row.id] = reason;
      }
      setRows(choices);
      skip(reasons);
      select([]);
    }
    read().catch((e) => {
      if (active) fail(String(e));
    });
    return () => {
      active = false;
    };
  }, [source, ws]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const chosen = selected.filter((row) => !imported(ws.p, row.id));
  const visible = rows?.filter(
    (r) =>
      !skipped["id:" + r.id] &&
      (selected.some((row) => row.id === r.id) ||
        (r.title + " " + r.type + " " + r.body)
          .toLowerCase()
          .includes(filter.trim().toLowerCase())),
  );
  const rejected = rows?.filter((r) => skipped["id:" + r.id]);
  function working(value: boolean) {
    lock(value);
    wait(value);
  }
  async function check(r: Entry) {
    working(true);
    try {
      const snapshot = await candidate(r, roots);
      if (snapshot)
        select((old) => [...old.filter((row) => row.id !== r.id), snapshot]);
      else {
        skip((old) => ({
          ...old,
          ["id:" + r.id]: "File unavailable, changed or potentially sensitive",
        }));
        fail("Could not include " + safeTitle(r) + ". See excluded items.");
      }
    } finally {
      working(false);
    }
  }
  function ready() {
    return (
      ws.readyToCopy &&
      client &&
      ws.client === client &&
      source === localSource(ws)
    );
  }
  async function copy() {
    if (!chosen.length || !ready() || busy) return;
    working(true);
    fail("");
    let count = 0;
    try {
      const checked: Candidate[] = [];
      for (const row of chosen) {
        const valid = await candidate({ ...row, updated: 0 }, roots);
        if (!valid)
          throw Error("Check files in " + row.title + " before copying.");
        checked.push(valid);
      }
      if (!ready()) throw Error("Reconnect and review your selection.");
      for (const row of checked) {
        if (imported(ws.p, row.id)) continue;
        ws.edit({
          ...row,
          updated: Date.now(),
          attachments: row.attachments.map((a) => ({
            ...a,
            url: URL.createObjectURL(a.file!),
          })),
        });
        count++;
      }
      await ws.flush(true);
      ws.notify(
        "Queued " + count + " for sharing. Check Team sync for upload status.",
      );
      close();
    } catch (e) {
      setRetry(count > 0);
      fail(
        (count ? "Items may already be queued. Retry saving locally. " : "") +
          String(e),
      );
    } finally {
      working(false);
    }
  }
  async function save() {
    working(true);
    try {
      await ws.flush(true);
      setRetry(false);
      fail("");
      close();
    } catch (e) {
      fail("Saving failed. " + String(e));
    } finally {
      working(false);
    }
  }
  return (
    <>
      <section className="localCopies">
        <strong>This computer / {ws.key.split(/[\\/]/).pop()}</strong>
        <p>
          Copy selected items and their files into{" "}
          <strong>{ws.session?.project.name || "the linked project"}</strong> on{" "}
          {ws.p.config && new URL(ws.p.config.url).host}. All members can read
          and edit them. Docs can become agent context.
        </p>
        <small>
          Originals stay local. Later changes are separate. Chats, commands and
          linked tasks are excluded. Select to check files for common
          credentials and preview them. Inspect private details yourself,
          especially in binary and compressed files.
        </small>
        {rows && rows.length > 0 && (
          <input
            type="search"
            aria-label="Search local work"
            placeholder="Search tasks and docs"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
        )}
        {error && <p role="alert">{error}</p>}
        {!error && !rows && <p>Checking local items and files...</p>}
        {visible && visible.length === 0 && (
          <p>{filter ? "No matches." : "No eligible local tasks or docs."}</p>
        )}
        {!!visible?.length && (
          <div className="copyItems">
            {visible.map((r) => {
              const copied = imported(ws.p, r.id);
              const saved = ws.p.entries.find((item) => item.id === r.id);
              const checked = chosen.find((row) => row.id === r.id);
              return (
                <div key={r.id} className="copyItem">
                  <label className="row">
                    <input
                      aria-label={"Copy " + r.title}
                      type="checkbox"
                      disabled={copied || busy}
                      checked={!!checked}
                      onChange={(e) =>
                        e.target.checked
                          ? check(r)
                          : select((old) =>
                              old.filter((row) => row.id !== r.id),
                            )
                      }
                    />
                    {r.type === "doc" ? <BookOpenText /> : <ListChecks />}
                    <strong className="grow">{r.title}</strong>
                    <small>
                      {copied
                        ? !saved || saved.deleted
                          ? "Previously removed"
                          : saved.localOnly
                            ? "Check team sync"
                            : saved.awaitingEcho
                              ? "Queued"
                              : "Already copied"
                        : r.type === "doc"
                          ? "Doc"
                          : r.stage || "To do"}
                    </small>
                  </label>
                  {r.body && (
                    <details>
                      <summary>
                        Read {r.type === "doc" ? "document" : "description"}
                      </summary>
                      <pre>{r.body}</pre>
                    </details>
                  )}
                  {!checked && r.attachments.length > 0 && (
                    <small>
                      {fileCount(r.attachments.length)}
                      {!copied ? " / select to preview" : ""}
                    </small>
                  )}
                  {checked?.attachments.map((a, i) => (
                    <button
                      key={i}
                      title={"Preview " + a.name}
                      onClick={() =>
                        show({ ...a, url: URL.createObjectURL(a.file!) })
                      }
                    >
                      <Paperclip />
                      {a.name}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        )}
        {!!rejected?.length && (
          <details>
            <summary>Excluded items ({rejected.length})</summary>
            {rejected.map((row) => (
              <p key={row.id}>
                <strong>{safeTitle(row)}</strong> / {skipped["id:" + row.id]}
              </p>
            ))}
          </details>
        )}
        {!ws.readyToCopy && (
          <p>Wait for team sync to finish connecting before copying.</p>
        )}
      </section>
      <footer className="row">
        <button disabled={busy} onClick={close}>
          {retry ? "Close" : "Cancel"}
        </button>
        <small className="grow">
          {chosen.length} selected /{" "}
          {fileCount(chosen.reduce((n, r) => n + r.attachments.length, 0))}
        </small>
        <button
          className="primary"
          onClick={retry ? save : copy}
          disabled={busy || (!retry && (!chosen.length || !ws.readyToCopy))}
        >
          {busy ? "Checking..." : retry ? "Retry saving" : "Copy to team"}
        </button>
      </footer>
      {preview && <Preview item={preview} close={() => show(undefined)} />}
    </>
  );
}
