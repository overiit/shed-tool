import { ReviewTags } from "./asset-labels";
import { confirmAction } from "./confirm";
import { memo, Fragment, type ReactNode } from "react";
import { marked, type Token } from "marked";
import { asset, call } from "./native";
import { splitResponse } from "./suggestions";
import { fileVisual, ReplyBlock, type Tools } from "./reply-blocks";
export function responseText(text: string) {
  return splitResponse(text).body;
}
export const ResponseText = memo(function ResponseText({
  text,
  ...tools
}: {
  text: string;
} & Tools) {
  const { root, preview } = tools;
  const opened = new Set<string>();
  let count = 0;
  function linked(token: Token) {
    if (token.type !== "link" && token.type !== "image") return;
    let path: string;
    try {
      path = decodeURIComponent(token.href.split("#")[0]).replace(/^\.\//, "");
    } catch {
      return;
    }
    const kind = fileVisual(path);
    if (!kind || opened.has(path) || count >= 12) return;
    if (
      kind === "model" &&
      tools.attachments?.some((a) => a.source?.replaceAll("\\", "/") === path)
    )
      return;
    opened.add(path);
    count++;
    return (
      <ReplyBlock
        key={path}
        kind={kind}
        tools={tools}
        text={JSON.stringify({ file: path })}
      />
    );
  }
  async function follow(href: string) {
    if (/^https:\/\//i.test(href)) {
      if (await confirmAction("Open this link in your browser?\n" + href))
        await call("assets", root, "web", { path: href });
      return;
    }
    const path = await call<string>("assets", root, "media", {
      path: decodeURIComponent(href.split("#")[0]).replace(
        /:\d+(?::\d+)?(?:-\d+(?::\d+)?)?$/,
        "",
      ),
    });
    preview(asset(root, path));
  }
  function children(tokens: Token[] = []): ReactNode {
    return tokens.map((token, i) => (
      <Fragment key={i}>{render(token)}</Fragment>
    ));
  }
  function render(t: Token): ReactNode {
    switch (t.type) {
      case "space":
        return null;
      case "hr":
        return <hr />;
      case "br":
        return <br />;
      case "heading":
        return <h3>{children(t.tokens)}</h3>;
      case "paragraph":
        return (
          <>
            <p>{children(t.tokens)}</p>
            {(t.tokens as Token[]).map(linked)}
          </>
        );
      case "strong":
        return <strong>{children(t.tokens)}</strong>;
      case "em":
        return <em>{children(t.tokens)}</em>;
      case "del":
        return <del>{children(t.tokens)}</del>;
      case "codespan":
        return <code>{t.text}</code>;
      case "code":
        if (t.lang === "shed-tags" && count++ < 12)
          return <ReviewTags text={t.text} />;
        if (
          /^shed-(?:graph|chart|html|canvas|scene|model|form)$/.test(t.lang) &&
          count++ < 12
        ) {
          return (
            <ReplyBlock kind={t.lang.slice(5)} text={t.text} tools={tools} />
          );
        }
        return (
          <pre>
            <code>{t.text}</code>
          </pre>
        );
      case "blockquote":
        return <blockquote>{children(t.tokens)}</blockquote>;
      case "text":
        return t.tokens ? children(t.tokens) : t.text;
      case "list": {
        const Tag = t.ordered ? "ol" : "ul";
        return (
          <Tag>
            {(t.items as { tokens: Token[] }[]).map((item, i) => (
              <li key={i}>{children(item.tokens || [])}</li>
            ))}
          </Tag>
        );
      }
      case "table": {
        const cells = (row: { tokens: Token[] }[]) =>
          row.map((cell, i) => <td key={i}>{children(cell.tokens)}</td>);
        return (
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>{cells(t.header)}</tr>
              </thead>
              <tbody>
                {t.rows.map((row: { tokens: Token[] }[], i: number) => (
                  <tr key={i}>{cells(row)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "link":
      case "image":
        return (
          <button
            className="textRef"
            title={t.href}
            onClick={() => follow(t.href)}
          >
            {t.text || t.href}
          </button>
        );
      default:
        return t.raw;
    }
  }
  try {
    return (
      <div className="answer">
        {children(
          marked.lexer(responseText(text), { gfm: true, breaks: true }),
        )}
      </div>
    );
  } catch {
    return text;
  }
});
