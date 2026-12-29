import { Box } from "lucide-react";
import { useEffect, useState } from "react";
import type { Attachment } from "./media";
import { workspace } from "./media-version";
import { call, chunkData } from "./native";

type Summary = {
  version: string;
  image?: string;
  names: string[];
  scenes: number;
  meshes: number;
  objects: number;
  materials: number;
  references: string[];
  partial: boolean;
  damaged: boolean;
};
let uploads = Promise.resolve();

export const isBlend = (item: Attachment) => /\.blend$/i.test(item.name);

async function inspect(item: Attachment, tile: boolean, signal: AbortSignal) {
  const root = workspace(item.url, item.source);
  if (root && !item.file)
    return call<Summary>("assets", root, "blend", { path: item.source, tile });
  const file = item.file;
  if (!file || (!tile && file.size > 24 * 1024 * 1024))
    throw Error(
      "Comparison and attachment previews are limited to 24 MiB. Use Assets for the working copy.",
    );
  const next = uploads.then(async () => {
    signal.throwIfAborted();
    const data = await chunkData(
      tile ? file.slice(0, 2 * 1024 * 1024) : file,
      signal,
    );
    signal.throwIfAborted();
    return call<Summary>("assets", "", "blend", { data, tile });
  });
  uploads = next.then(
    () => {},
    () => {},
  );
  return next;
}

export function Blender({
  item,
  tile = false,
  pick,
}: {
  item: Attachment;
  tile?: boolean;
  pick?: (part: string) => void;
}) {
  const [result, set] = useState<Summary | string>();
  const { url, file, name, source } = item;
  useEffect(() => {
    const control = new AbortController();
    const finish = (value: Summary | string) => {
      if (!control.signal.aborted) set(value);
    };
    const timer = setTimeout(
      () =>
        inspect({ url, file, name, source }, tile, control.signal).then(
          finish,
          (error) => finish(String(error)),
        ),
      tile ? 25 : 90,
    );
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [url, file, source, name, tile]);
  if (!result || typeof result === "string")
    return tile ? (
      <Box />
    ) : (
      <p role="status">
        {result
          ? "Blender preview unavailable. " + result
          : "Reading Blender preview..."}
      </p>
    );
  const thumbnail = result.image && (
    <img
      alt={tile ? "" : "Saved Blender preview"}
      draggable={false}
      src={"data:image/png;base64," + result.image}
    />
  );
  if (tile) return thumbnail || <Box />;
  const count = (n: number, label: string) =>
    n + " " + label + (n === 1 ? "" : label === "mesh" ? "es" : "s");
  return (
    <section className="blendInfo">
      <div className="blendHeader">
        {thumbnail || <Box />}
        <div>
          <strong>Blender {result.version}</strong>
          <small>
            {result.image ? "Saved preview" : "No embedded preview"}
          </small>
          <span>
            {count(result.scenes, "scene")} / {count(result.objects, "object")}
          </span>
          <span>
            {count(result.meshes, "mesh")} /{" "}
            {count(result.materials, "material")}
          </span>
        </div>
      </div>
      {result.damaged && (
        <small role="status">
          Damaged or truncated file. Only part of the scene was read.
        </small>
      )}
      {result.objects > 0 && !result.names.length && (
        <small>Object names unavailable for this file layout.</small>
      )}
      {result.partial && (
        <small>Partial scan. This file exceeds the preview limit.</small>
      )}
      {result.names.length > 0 && (
        <details open={result.names.length <= 6}>
          <summary>Objects{pick ? " / Select to comment" : ""}</summary>
          <div className="blendObjects">
            {result.names.map((part, index) =>
              pick ? (
                <button
                  key={index}
                  type="button"
                  onClick={() => pick(part)}
                  title={part}
                >
                  {part}
                </button>
              ) : (
                <span key={index}>{part}</span>
              ),
            )}
          </div>
          {result.objects > result.names.length && (
            <small>
              Showing the first {result.names.length} named objects.
            </small>
          )}
        </details>
      )}
      {result.references.length > 0 && (
        <details open={result.references.length < 3}>
          <summary>Linked paths</summary>
          {result.references.map((path) => (
            <code key={path}>{"//" + path}</code>
          ))}
        </details>
      )}
    </section>
  );
}
