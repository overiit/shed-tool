import { useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { CircleCheck, FolderOpen } from "lucide-react";
import { downloadFolder } from "./Download";
import { leaf } from "./native";

export function ProjectFolder({
  clone,
  busy,
  path,
  current,
  candidates,
  proposed,
  folder,
  name,
  download,
}: {
  clone: boolean;
  busy: boolean;
  path: string;
  current: string;
  candidates: string[];
  proposed: string;
  folder: (value: string) => void;
  name: string;
  download?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [editing, edit] = useState(false);
  const matched = !clone && candidates.includes(path);
  const ready = matched && candidates.length === 1 && !editing;
  return (
    <section className={ready ? "projectFolder folderReady" : "projectFolder"}>
      {!clone && (candidates.length > 1 || (candidates.length && !path)) ? (
        <div className="folderMatches">
          <strong>Matching folders</strong>
          {candidates.map((dir) => (
            <button
              type="button"
              className="serverProject"
              key={dir}
              aria-pressed={path === dir}
              disabled={busy}
              onClick={() => folder(dir)}
            >
              <FolderOpen />
              <span className="grow">
                <strong>{leaf(dir)}</strong>
                <small>{dir}</small>
              </span>
              {dir === current && <small>Open now</small>}
            </button>
          ))}
        </div>
      ) : null}
      <div className="folderLine">
        <label className="grow">
          {ready ? (
            <span>
              <FolderOpen />
              Local folder / <bdi>{leaf(path)}</bdi>
            </span>
          ) : clone ? (
            "Save to a new folder"
          ) : (
            "Project folder"
          )}
          {ready ? (
            <output aria-label="Local checkout" dir="ltr">
              {path}
            </output>
          ) : (
            <div className="row">
              <input
                className="grow"
                ref={input}
                aria-label="Local checkout"
                title={path}
                dir="ltr"
                disabled={busy}
                value={path}
                onChange={(e) => {
                  edit(true);
                  folder(e.target.value);
                }}
              />
              <button
                title="Choose local folder"
                disabled={busy}
                onClick={async () => {
                  const dir = await open({ directory: true });
                  if (dir) folder(clone ? downloadFolder(dir, name) : dir);
                }}
              >
                <FolderOpen />
              </button>
            </div>
          )}
        </label>
        {matched && candidates.length === 1 && (
          <div className="row">
            {ready && (
              <button
                className="outline"
                type="button"
                disabled={busy}
                onClick={() => {
                  edit(true);
                  requestAnimationFrame(() => {
                    input.current?.focus();
                    input.current?.select();
                  });
                }}
              >
                Change folder
              </button>
            )}
            {download && (
              <button type="button" disabled={busy} onClick={download}>
                Download a copy
              </button>
            )}
          </div>
        )}
      </div>
      {clone && proposed && (
        <small>
          Shed will create this folder when you start the download. You can
          change its name or location.
        </small>
      )}
      {matched && (
        <div className="matchedFolder">
          <CircleCheck size={16} />{" "}
          <span>Matching project found. No download needed.</span>
        </div>
      )}
    </section>
  );
}
