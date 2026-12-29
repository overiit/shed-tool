import { useEffect, useState } from "react";
import { BookOpenText, ListChecks, Paperclip } from "lucide-react";
import { candidate, imported, type Candidate } from "./local-work";
import { Preview, type Attachment } from "./media";
import { recent } from "./projects";
import type { Workspace } from "./session";
import { storedLocalWork } from "./state";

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
}: {
  ws: Workspace;
  projects: Workspace[];
  roots: string[];
  close: () => void;
}) {
  const source = localSource(ws);
  const [rows, setRows] = useState<Candidate[]>(),
    [selected, select] = useState<string[]>([]),
    [skipped, skip] = useState(0),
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
      const choices: Candidate[] = [];
      let blocked = 0;
      for (const row of entries) {
        if (!active) return;
        if (row.deleted || !["task", "doc"].includes(row.type)) continue;
        const copy = await candidate(row, roots);
        if (copy) choices.push(copy);
        else blocked++;
      }
      if (active) {
        setRows(choices);
        skip(blocked);
      }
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
  const chosen =
    rows?.filter((r) => selected.includes(r.id) && !imported(ws.p, r.id)) || [];
  const visible = rows?.filter(
    (r) =>
      selected.includes(r.id) ||
      (r.title + " " + r.type + " " + r.body)
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
  );
  async function copy() {
    if (
      !chosen.length ||
      !ws.readyToCopy ||
      !client ||
      ws.client !== client ||
      source !== localSource(ws)
    )
      return;
    wait(true);
    fail("");
    try {
      for (const row of chosen) {
        if (imported(ws.p, row.id)) continue;
        ws.edit({
          ...row,
          updated: Date.now(),
          attachments: row.attachments.map((a) => ({
            ...a,
            url: URL.createObjectURL(a.file!),
          })),
        });
      }
      await ws.flush(true);
      ws.notify(
        "Queued " +
          chosen.length +
          " for sharing. Check Team sync for upload status.",
      );
      close();
    } catch (e) {
      fail(String(e));
      wait(false);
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
          linked tasks are excluded. Check files for private information before
          sharing.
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
              return (
                <div key={r.id} className="copyItem">
                  <label className="row">
                    <input
                      aria-label={"Copy " + r.title}
                      type="checkbox"
                      disabled={copied || busy}
                      checked={selected.includes(r.id) && !copied}
                      onChange={(e) =>
                        select(
                          e.target.checked
                            ? [...selected, r.id]
                            : selected.filter((id) => id !== r.id),
                        )
                      }
                    />
                    {r.type === "doc" ? <BookOpenText /> : <ListChecks />}
                    <strong className="grow">{r.title}</strong>
                    <small>
                      {copied
                        ? "Already copied"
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
                  {r.attachments.map((a, i) => (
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
        {skipped > 0 && (
          <small>
            Skipped {skipped} linked, sensitive or unsupported items. Missing or
            oversized files stay with their originals.
          </small>
        )}
        {!ws.readyToCopy && (
          <p>Wait for team sync to finish connecting before copying.</p>
        )}
      </section>
      <footer className="row">
        <button onClick={close}>Cancel</button>
        <small className="grow">
          {chosen.length} selected /{" "}
          {chosen.reduce((n, r) => n + r.attachments.length, 0)} files
        </small>
        <button
          className="primary"
          onClick={copy}
          disabled={!chosen.length || busy || !ws.readyToCopy}
        >
          Copy to team
        </button>
      </footer>
      {preview && <Preview item={preview} close={() => show(undefined)} />}
    </>
  );
}
