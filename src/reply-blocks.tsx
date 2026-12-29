import { useEffect, useMemo, useState } from "react";
import { asset, call } from "./native";
import { Gallery, type Attachment } from "./media";
import { Form, readFields } from "./suggestions";
import { Visual } from "./visuals";

const tags = new Set(
  "article section aside header footer main div span h1 h2 h3 h4 h5 h6 p br hr ol ul li dl dt dd b strong i em code pre small mark table tbody thead tr th td blockquote figure figcaption details summary progress meter".split(
    " ",
  ),
);
const allowedStyle =
  /^(?:display|gap|(?:align|justify)-(?:items|content|self)|padding(?:-\w+)?|margin(?:-\w+)?|border(?:-\w+){0,2}|font(?:-\w+)?|color|background(?:-color)?|opacity|line-height|text-align|grid-template-columns|flex(?:-\w+)?|(?:min-|max-)?(?:width|height)|letter-spacing|white-space|overflow|box-sizing)$/;
function isolate(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const frame = document.createElement("div");
  let count = 0;
  function append(source: Node, parent: HTMLElement, depth: number) {
    if (depth > 32 || ++count > 2500) return;
    if (source.nodeType === Node.TEXT_NODE) {
      parent.append(source.textContent || "");
      return;
    }
    if (!(source instanceof Element) || !tags.has(source.localName)) return;
    const node = document.createElement(source.localName);
    for (const entry of (source.getAttribute("style") || "").split(";")) {
      const [property, value] = entry.split(":").map((s) => s.trim());
      if (
        allowedStyle.test(property) &&
        value &&
        /^[a-zA-Z0-9 ,#.%+-]+$/.test(value)
      )
        node.style.setProperty(property, value);
    }
    for (const attr of ["value", "min", "max", "colspan"]) {
      const value = source.getAttribute(attr);
      if (value && /^[0-9.]{1,6}$/.test(value)) node.setAttribute(attr, value);
    }
    parent.append(node);
    for (const child of source.childNodes) append(child, node, depth + 1);
  }
  for (const node of template.content.childNodes) append(node, frame, 0);
  return (
    "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'\"><style>body{margin:16px;background:#1f201f;color:#f0efe9;font:14px/1.5 system-ui;overflow-wrap:anywhere}table{border-collapse:collapse}td,th{border:1px solid #525252;padding:6px}progress{accent-color:#e9b46b}</style>" +
    frame.innerHTML
  );
}

export type Tools = {
  root: string;
  preview: (a: Attachment) => void;
  attach?: (a: Attachment) => void;
  apply?: (s: string) => void;
  attachments?: Attachment[];
};

export function fileVisual(path: string) {
  if (
    !path ||
    path.startsWith("/") ||
    path.includes(":") ||
    path.split(/[\\/]/).includes("..")
  )
    return;
  if (/\.(glb|gltf|obj|stl|blend)$/i.test(path)) return "model";
  return path.match(/\.(graph|chart|scene|canvas)\.json$/i)?.[1].toLowerCase();
}

function Resource({ path, tools }: { path: string; tools: Tools }) {
  const { root, attachments } = tools;
  const [result, set] = useState<Attachment | string>();
  const [error, fail] = useState(false);
  const kind = fileVisual(path);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function read() {
      const file =
        attachments?.find((a) => a.source?.replaceAll("\\", "/") === path) ??
        asset(root, await call<string>("assets", root, "media", { path }));
      if (!active) return;
      if (kind === "model") {
        set(file);
        return;
      }
      const blob =
        file.file ??
        (await fetch(file.url, { signal: controller.signal }).then((response) =>
          response.blob(),
        ));
      if (!blob || blob.size > 100000) throw Error();
      const content = await blob.text();
      if (active) set(content);
    }
    read().catch(() => {
      if (active) fail(true);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [path, root, kind, attachments]);
  if (error) return <small>Preview unavailable: {path}</small>;
  if (result === undefined) return <small>Opening {path}...</small>;
  return typeof result === "string" ? (
    <ReplyBlock kind={kind!} text={result} tools={tools} nested />
  ) : (
    <Gallery items={[result]} open={tools.preview} attach={tools.attach} />
  );
}

export function ReplyBlock({
  kind,
  text,
  tools,
  nested = false,
}: {
  kind: string;
  text: string;
  tools: Tools;
  nested?: boolean;
}) {
  const source = useMemo(
    () => (kind === "html" && text.length <= 100000 ? isolate(text) : ""),
    [kind, text],
  );
  if (source)
    return (
      <figure className="replyVisual">
        <figcaption>HTML preview / Offline</figcaption>
        <iframe
          title="HTML preview"
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={source}
        />
      </figure>
    );
  if (kind === "form" && tools.apply) {
    const fields = readFields(text);
    if (fields.length) return <Form initial={fields} apply={tools.apply} />;
  }
  if (text.length <= 100000) {
    try {
      const spec = JSON.parse(text);
      if (spec && typeof spec === "object" && !Array.isArray(spec)) {
        if (
          !nested &&
          typeof spec.file === "string" &&
          fileVisual(spec.file) === kind
        )
          return <Resource path={spec.file} tools={tools} />;
        if (["chart", "graph", "canvas", "scene"].includes(kind))
          return <Visual kind={kind} spec={spec} />;
      }
    } catch {}
  }
  return (
    <pre>
      <code>{text}</code>
    </pre>
  );
}
