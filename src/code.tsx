import { createContext, useContext, useLayoutEffect, useRef } from "react";
import {
  EditorState,
  Prec,
  StateEffect,
  type Extension,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { StreamLanguage } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { markdown } from "@codemirror/lang-markdown";
import { cpp, csharp, shader } from "@codemirror/legacy-modes/mode/clike";
import { search } from "@codemirror/search";
import { indentWithTab } from "@codemirror/commands";

export type OpenFile = (
  path: string,
  line?: number,
  resourceFrom?: string,
) => void;
export const EditorOpen = createContext<OpenFile | undefined>(undefined);

const gd = StreamLanguage.define({
  name: "gdscript",
  startState: () => ({ quote: "" }),
  token(stream, state) {
    if (stream.eatSpace()) return null;
    if (!state.quote && stream.match(/^#.*/)) return "comment";
    if (!state.quote && stream.match(/^@\w+/)) return "meta";
    if (!state.quote && stream.match(/^["']/)) {
      const quote = stream.current();
      state.quote = stream.match(quote.repeat(2)) ? quote.repeat(3) : quote;
    }
    if (state.quote) {
      while (!stream.eol()) {
        if (stream.match(state.quote)) {
          state.quote = "";
          break;
        }
        if (stream.next() === "\\") stream.next();
      }
      if (state.quote.length === 1) state.quote = "";
      return "string";
    }
    if (stream.match(/^(?:0x[\da-fA-F]+|0b[01]+|\d+(?:\.\d+)?)/))
      return "number";
    if (
      stream.match(
        /^(?:and|or|not|as|assert|await|break|breakpoint|class|class_name|const|continue|elif|else|enum|extends|for|func|get|if|in|is|match|pass|preload|return|self|set|signal|static|super|var|void|while|yield)\b/,
      )
    )
      return "keyword";
    if (stream.match(/^(?:true|false|null|PI|TAU|INF|NAN)\b/)) return "atom";
    if (stream.match(/^(?:[A-Z]\w*|bool|int|float)\b/)) return "typeName";
    if (stream.match(/^\w+(?=\()/)) return "variableName.function";
    if (!stream.match(/^\w+/)) stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "#" } },
});
function language(path: string) {
  const ext = path.toLowerCase().split(".").pop();
  switch (ext) {
    case "gd":
    case "gdscript":
    case "gdscript4":
    case "tres":
    case "tscn":
    case "godot":
      return gd;
    case "htm":
    case "html":
    case "xml":
    case "svg":
      return html();
    case "js":
    case "javascript":
    case "jsx":
    case "mjs":
    case "cjs":
    case "ts":
    case "tsx":
    case "typescript":
      return javascript({
        jsx: ext.endsWith("x"),
        typescript: ext.startsWith("t"),
      });
    case "rs":
    case "rust":
      return rust();
    case "md":
    case "markdown":
      return markdown();
    case "json":
      return json();
    case "css":
      return css();
    case "py":
    case "python":
      return python();
    case "cs":
    case "csharp":
      return StreamLanguage.define(csharp);
    case "cpp":
    case "c":
    case "h":
      return StreamLanguage.define(cpp);
    case "gdshader":
    case "glsl":
      return StreamLanguage.define(shader);
    default:
      return [];
  }
}
export function parseReference(value: string) {
  const raw = value
    .trim()
    .replace(/^@/, "")
    .replace(/^res:\/\//, "")
    .replaceAll("\\", "/");
  const line = raw.match(/(?::|#L)(\d+)(?::\d+)?(?:-L?\d+)?$/i);
  return {
    path: line ? raw.slice(0, line.index) : raw,
    line: line ? Number(line[1]) : undefined,
  };
}

function follow(line: string, at: number, source: string, open: OpenFile) {
  const paths = line.matchAll(
    /(["'])(.+?)\1|(?:res:\/\/)?[\w./\\-]+\.[\w-]+(?::\d+|#L\d+)?/g,
  );
  for (const match of paths) {
    if (at < match.index! || at > match.index! + match[0].length) continue;
    const raw = (match[2] || match[0]).replace(/^\*(?=res:\/\/)/, "");
    const ref = parseReference(raw);
    if (!/\.[\w-]+$/.test(ref.path)) continue;
    const parts = ref.path.startsWith(".")
      ? source.split("/").slice(0, -1)
      : [];
    for (const segment of ref.path.split("/")) {
      if (segment === "..") {
        if (!parts.length) return false;
        parts.pop();
      } else if (segment && segment !== ".") parts.push(segment);
    }
    open(
      parts.join("/"),
      ref.line,
      raw.startsWith("res://") ? source : undefined,
    );
    return true;
  }
  return false;
}
export type CodeMemory = {
  state?: EditorState;
  scroll?: { top: number; left: number };
};
type CodeProps = {
  memory?: CodeMemory;
  jump?: boolean;
  path: string;
  text: string;
  onReady?: (v: EditorView | undefined) => void;
  change?: (text: string) => void;
  save?: () => void;
};
export function CodePreview(props: CodeProps) {
  const { path, text, change } = props,
    edit = !!change;
  const host = useRef<HTMLDivElement>(null),
    latest = useRef(props),
    open = useContext(EditorOpen);
  latest.current = props;
  const visit = useRef(open);
  visit.current = open;
  useLayoutEffect(() => {
    const memory = props.memory;
    const extensions: Extension = [
      basicSetup,
      oneDark,
      language(path),
      search({ top: true }),
      EditorState.readOnly.of(!edit),
      EditorView.editable.of(edit),
      EditorView.contentAttributes.of({
        "aria-label": (edit ? "Edit " : "Preview ") + path,
        tabindex: "0",
        spellcheck: "false",
      }),
      EditorView.domEventHandlers({
        mousedown(e, v) {
          if (!(e.ctrlKey || e.metaKey) || !visit.current) return false;
          const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
          if (pos === null) return false;
          const line = v.state.doc.lineAt(pos);
          return follow(line.text, pos - line.from, path, visit.current);
        },
      }),
      edit
        ? [
            Prec.high(
              keymap.of([
                {
                  key: "Mod-s",
                  run: () => {
                    latest.current.save?.();
                    return true;
                  },
                },
                indentWithTab,
              ]),
            ),
            EditorView.updateListener.of((u) => {
              if (u.docChanged) latest.current.change?.(u.state.doc.toString());
            }),
          ]
        : [],
    ];
    const prior =
      memory?.state?.doc.toString() === text ? memory.state : undefined;
    const view = new EditorView({
      parent: host.current!,
      state: prior
        ? prior.update({ effects: StateEffect.reconfigure.of(extensions) })
            .state
        : EditorState.create({ doc: text, extensions }),
    });
    const scroll = memory?.scroll;
    const track = () => {
      if (memory)
        memory.scroll = {
          top: view.scrollDOM.scrollTop,
          left: view.scrollDOM.scrollLeft,
        };
    };
    const restore =
      prior && scroll && !props.jump
        ? requestAnimationFrame(() =>
            view.scrollDOM.scrollTo(scroll.left, scroll.top),
          )
        : 0;
    if (memory) {
      memory.state = undefined;
      memory.scroll = undefined;
      view.scrollDOM.addEventListener("scroll", track);
    }
    latest.current.onReady?.(view);
    return () => {
      cancelAnimationFrame(restore);
      if (memory) {
        view.scrollDOM.removeEventListener("scroll", track);
        memory.state = view.state.update({
          effects: StateEffect.reconfigure.of(basicSetup),
        }).state;
      }
      latest.current.onReady?.(undefined);
      view.destroy();
    };
  }, [path, edit]);
  useLayoutEffect(() => {
    if (edit || !host.current) return;
    const editor = host.current.querySelector(".cm-editor");
    const v = editor && EditorView.findFromDOM(editor as HTMLElement);
    if (v && v.state.doc.toString() !== text.replaceAll("\r\n", "\n"))
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: text },
      });
  }, [text, edit]);
  return (
    <div
      ref={host}
      className={edit ? "sourceEditor" : "codePreview fileContents"}
    />
  );
}
