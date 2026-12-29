import { receiveCopy } from "./project-transfer";
import { useEffect, useState } from "react";
import { endpoint, HttpError, request, type Config } from "../sync/client";
import {
  isFileId,
  isId,
  MAX_BUNDLE,
  type Project,
  type ProjectCopy,
} from "../sync/protocol";
import { binary, git } from "./native";
import { confirmAction } from "./confirm";

type Preview = Omit<ProjectCopy, "published"> & {
  files: number;
  commits: number;
};
type Connection = Pick<Config, "url" | "key">;
function route(config: Connection, id: string) {
  if (!isId(id) || id === "." || id === "..")
    throw Error("Invalid project ID.");
  return endpoint(config.url) + "/v1/projects/" + id + "/bundle";
}
function info(raw: unknown) {
  const copy = raw as ProjectCopy;
  if (
    !copy ||
    typeof copy.sha !== "string" ||
    !isFileId(copy.sha) ||
    !["main", "master"].includes(copy.branch) ||
    typeof copy.head !== "string" ||
    !/^[a-f0-9]{40}$/.test(copy.head) ||
    !Number.isSafeInteger(copy.size) ||
    copy.size < 1 ||
    copy.size > MAX_BUNDLE ||
    !Number.isSafeInteger(copy.published)
  )
    throw Error("The server returned an invalid project copy.");
  return copy;
}
export async function publishedCopy(
  config: Connection,
  id: string,
  signal?: AbortSignal,
) {
  const data = await (
    await request(route(config, id), {}, config.key, signal)
  ).json();
  return data?.copy === null ? null : info(data.copy);
}
export function description(copy: ProjectCopy | Preview) {
  return [
    copy.branch,
    copy.head.slice(0, 8),
    copy.size < 1048576
      ? Math.ceil(copy.size / 1024) + " KB"
      : (copy.size / 1048576).toFixed(1) + " MB",
  ].join(" / ");
}

export async function installCopy(
  config: Connection,
  project: Project,
  copy: ProjectCopy,
  target: string,
  progress: (state: { label: string; controller?: AbortController }) => void,
) {
  if (
    !(await confirmAction(
      "Download " +
        project.name +
        " from " +
        new URL(config.url).host +
        "?\n\n" +
        description(copy) +
        "\n" +
        copy.head +
        "\n\nOnly open code from an owner and server you trust. This saves the complete committed history to a new folder. It does not configure a Git remote or keep files up to date.\n\n" +
        target,
    ))
  )
    return false;
  const controller = new AbortController();
  const report = (percent: number) =>
    progress({ label: "Downloading copy " + percent + "% ", controller });
  report(0);
  const bytes = await receiveCopy(
    request(
      route(config, project.id) + "/" + copy.sha,
      {},
      config.key,
      controller.signal,
      1800000,
    ),
    copy.size,
    controller,
    report,
  );
  progress({ label: "Verifying files and history..." });
  let data = "";
  if (typeof bytes.toBase64 === "function") data = bytes.toBase64();
  else {
    for (let i = 0; i < bytes.length; i += 12288)
      data += btoa(String.fromCharCode(...bytes.subarray(i, i + 12288)));
  }
  await git(target, "bundleInstall", {
    head: copy.head,
    sha: copy.sha,
    branch: copy.branch,
    data,
  });
  return true;
}

export function PublishCopy({
  root,
  config,
  project,
}: {
  root: string;
  config: Config;
  project: Project;
}) {
  const [copy, setCopy] = useState<ProjectCopy | null>();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const [busy, wait] = useState("");
  const [upload, setUpload] = useState<AbortController>();
  useEffect(() => () => upload?.abort(), [upload]);
  const [refresh, reload] = useState(0);
  const [reviewed, review] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setCopy(undefined);
    setPreview(undefined);
    setError("");
    publishedCopy(config, project.id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setCopy(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(
            e instanceof HttpError && e.code === 404
              ? "Update the server to publish project copies."
              : "Could not check the published copy. Reconnect and try again.",
          );
      });
    return () => controller.abort();
  }, [config.key, config.url, root, project.id, refresh]);
  async function run(label: string, action: () => Promise<void>) {
    setError("");
    wait(label);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      wait("");
      setUpload(undefined);
    }
  }
  return (
    <section className="copyPanel" aria-label="Project copy">
      <strong>Project copy</strong>
      <p>
        {copy
          ? "Available to everyone on this server since " +
            new Date(copy.published).toLocaleString() +
            "."
          : "No Git remote. Give teammates a starting copy here or send it privately."}
      </p>
      {copy && <code>{description(copy)}</code>}
      {preview ? (
        <>
          <strong>Review before sharing</strong>
          <code>{description(preview)}</code>
          <small>
            {preview.commits} {preview.commits === 1 ? "commit" : "commits"} /{" "}
            {preview.files} files in the latest version
          </small>
          <p>
            Every server member can keep the full history of this branch,
            including merged work, deleted files and author emails. Uncommitted
            changes, local Git settings and unrelated branches stay here.
          </p>
          <label className="row">
            <input
              type="checkbox"
              checked={reviewed}
              disabled={!!busy}
              onChange={(e) => review(e.target.checked)}
            />
            I checked the history for secrets. I can share it with everyone on
            this server.
          </label>
          <div className="row wrap">
            <button
              className="primary"
              disabled={!reviewed || !!busy}
              onClick={() =>
                run("Publishing copy", async () => {
                  const data = await git<Preview & { data: string }>(
                    root,
                    "bundleExport",
                    { sha: preview.sha },
                  );
                  const controller = new AbortController();
                  setUpload(controller);
                  const response = await request(
                    route(config, project.id) +
                      "/" +
                      preview.sha +
                      (copy ? "?previous=" + copy.sha : ""),
                    { method: "PUT", body: binary(data.data) },
                    config.key,
                    controller.signal,
                    1800000,
                  ).catch((e) => {
                    if (controller.signal.aborted)
                      throw Error(
                        "Upload stopped. Refresh to check if the server received the copy.",
                      );
                    throw e;
                  });
                  const result = info((await response.json()).copy);
                  if (result.sha !== preview.sha)
                    throw Error(
                      "Unexpected copy receipt. Refresh before retrying.",
                    );
                  setCopy(result);
                  setPreview(undefined);
                })
              }
            >
              {copy ? "Replace published copy" : "Publish copy"}
            </button>
            <button disabled={!!busy} onClick={() => setPreview(undefined)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <small>
            Only committed history from main or master. No automatic updates.
            Use a Git remote for large projects or LFS.
          </small>
          <div className="row wrap">
            <button
              disabled={!!busy || copy === undefined}
              onClick={() =>
                run("Checking history locally", async () => {
                  review(false);
                  const next = await git<Preview>(root, "bundlePreview");
                  if (next.sha === copy?.sha)
                    throw Error("The current branch is already published.");
                  setPreview(next);
                })
              }
            >
              Review project copy
            </button>
            {copy && (
              <button
                disabled={!!busy}
                onClick={() =>
                  run("Removing copy", async () => {
                    if (
                      !(await confirmAction(
                        "Remove this download from the server? Previously downloaded copies and backups stay with their owners.",
                      ))
                    )
                      return;
                    await request(
                      route(config, project.id) + "/" + copy.sha,
                      { method: "DELETE" },
                      config.key,
                    );
                    setCopy(null);
                  })
                }
              >
                Remove download
              </button>
            )}
          </div>
        </>
      )}
      {busy && (
        <small role="status">
          {busy}...{" "}
          {upload && (
            <button type="button" onClick={() => upload.abort()}>
              Stop upload
            </button>
          )}
        </small>
      )}
      {error && (
        <div role="alert">
          {error}{" "}
          <button disabled={!!busy} onClick={() => reload((v) => v + 1)}>
            Refresh
          </button>
        </div>
      )}
    </section>
  );
}
