import { TableKit } from "@tiptap/extension-table";
import { Table2, Minus } from "lucide-react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { useLayoutEffect, useRef, useState } from "react";
import {
  Bold,
  Italic,
  Heading2,
  Code,
  List,
  ListOrdered,
  Quote,
  Undo2,
  Redo2,
  Paperclip,
  GripVertical,
  Plus,
} from "lucide-react";
type Props = {
  value: string;
  label: string;
  change?: (text: string) => void;
  files?: (files: File[]) => void;
};
export function Blocks({ value, label, change, files }: Props) {
  const upload = useRef<HTMLInputElement>(null),
    [index, setIndex] = useState(0),
    [hidden, hide] = useState(false);
  const box = useRef<HTMLDivElement>(null),
    editor = useRef<Editor | null>(null),
    latest = useRef({ change, files }),
    from = useRef(-1);
  latest.current = { change, files };
  const [, tick] = useState(0),
    [grip, G] = useState({ i: 0, y: 0 }),
    [bar, B] = useState<number>();
  useLayoutEffect(() => {
    const e = new Editor({
      element: box.current!,
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
          link: { openOnClick: false },
        }),
        TableKit,
        Markdown,
      ],
      content: value,
      contentType: "markdown",
      editable: !!change,
      editorProps: {
        attributes: {
          "aria-label": label,
          role: "textbox",
          "aria-multiline": "true",
        },
        handlePaste: (_, event) => {
          if (!event.clipboardData?.files.length) return false;
          latest.current.files?.(Array.from(event.clipboardData.files));
          return true;
        },
      },
      onUpdate: ({ editor }) => {
        hide(false);
        setIndex(0);
        latest.current.change?.(editor.getMarkdown());
      },
      onBlur: () => hide(true),
      onTransaction: () => tick((n) => n + 1),
    });
    editor.current = e;
    return () => {
      editor.current = null;
      e.destroy();
    };
  }, [!!change]);
  useLayoutEffect(() => {
    const e = editor.current;
    if (e && !e.isFocused && e.getMarkdown() !== value)
      e.commands.setContent(value, {
        contentType: "markdown",
        emitUpdate: false,
      });
  }, [value]);
  function blocks() {
    return Array.from(
      box.current?.querySelector(".tiptap")?.children || [],
    ) as HTMLElement[];
  }
  function move(a: number, to: number) {
    const e = editor.current;
    if (!e) return;
    const { doc, tr } = e.state;
    const nodes = doc.content.content.slice();
    if (!nodes[a]) return;
    let end = a + 1;
    if (nodes[a].type.name === "heading")
      while (
        end < nodes.length &&
        (nodes[end].type.name !== "heading" ||
          nodes[end].attrs.level > nodes[a].attrs.level)
      )
        end++;
    if (to >= a && to <= end) return;
    const group = nodes.splice(a, end - a);
    nodes.splice(to > a ? to - group.length : to, 0, ...group);
    e.view.dispatch(tr.replaceWith(0, doc.content.size, nodes));
    G({ i: 0, y: 0 });
  }
  function target(y: number) {
    const els = blocks();
    const n = els.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return n < 0 ? els.length : n;
  }
  const e = editor.current;
  const pos = e?.state.selection.$from;
  const slash =
    change &&
    pos &&
    pos.parent.type.name === "paragraph" &&
    pos.parent.textContent.match(/^\/([a-z ]*)$/i);
  const commands = [
    [
      "Table",
      Table2,
      () =>
        e
          ?.chain()
          .focus()
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run(),
    ],
    ["File upload", Paperclip, () => upload.current?.click()],
    [
      "Heading",
      Heading2,
      () => e?.chain().focus().setHeading({ level: 2 }).run(),
    ],
    ["Bullet list", List, () => e?.chain().focus().toggleBulletList().run()],
    [
      "Numbered list",
      ListOrdered,
      () => e?.chain().focus().toggleOrderedList().run(),
    ],
    ["Quote", Quote, () => e?.chain().focus().toggleBlockquote().run()],
    ["Code block", Code, () => e?.chain().focus().toggleCodeBlock().run()],
    ["Divider", Minus, () => e?.chain().focus().setHorizontalRule().run()],
  ] as const;
  const options =
    slash && !hidden
      ? commands.filter(([name]) =>
          name.toLowerCase().includes(slash[1].toLowerCase()),
        )
      : [];
  function insert(i: number) {
    if (!pos || !options[i]) return;
    e?.commands.deleteRange({ from: pos.start(), to: pos.end() });
    options[i][2]();
  }
  const slashMenu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = slashMenu.current;
    if (!menu || !e) return;
    if (!menu.matches(":popover-open")) menu.showPopover();
    const place = () => {
      if (e.isDestroyed || !menu.isConnected) return;
      const rect = e.view.coordsAtPos(e.state.selection.from);
      menu.style.left =
        Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 12)) +
        "px";
      menu.style.top =
        Math.max(
          8,
          rect.bottom + menu.offsetHeight + 12 > innerHeight
            ? rect.top - menu.offsetHeight - 8
            : rect.bottom + 6,
        ) + "px";
    };
    place();
    menu
      .querySelector<HTMLElement>("[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest" });
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  });
  const tools = [
    [
      "Heading",
      Heading2,
      () => e?.chain().focus().toggleHeading({ level: 2 }).run(),
      "heading",
    ],
    ["Bold", Bold, () => e?.chain().focus().toggleBold().run(), "bold"],
    ["Italic", Italic, () => e?.chain().focus().toggleItalic().run(), "italic"],
    ["Inline code", Code, () => e?.chain().focus().toggleCode().run(), "code"],
    [
      "Bullets",
      List,
      () => e?.chain().focus().toggleBulletList().run(),
      "bulletList",
    ],
    [
      "Numbered list",
      ListOrdered,
      () => e?.chain().focus().toggleOrderedList().run(),
      "orderedList",
    ],
    [
      "Quote",
      Quote,
      () => e?.chain().focus().toggleBlockquote().run(),
      "blockquote",
    ],
    ["Undo", Undo2, () => e?.chain().focus().undo().run(), ""],
    ["Redo", Redo2, () => e?.chain().focus().redo().run(), ""],
  ] as const;
  return (
    <div
      onKeyDownCapture={(ev) => {
        if (!options.length) return;
        if (
          ["Enter", "Tab", "ArrowDown", "ArrowUp", "Escape"].includes(ev.key)
        ) {
          ev.stopPropagation();
          ev.preventDefault();
          if (ev.key === "Escape") hide(true);
          else if (ev.key.startsWith("Arrow"))
            setIndex(
              (index + (ev.key === "ArrowUp" ? -1 : 1) + options.length) %
                options.length,
            );
          else insert(index);
        }
      }}
      className={"blocks" + (change ? " editable" : "")}
      onDragOver={(ev) => {
        if (!change) return;
        ev.preventDefault();
        if (from.current >= 0) {
          const el = blocks()[target(ev.clientY)];
          B(el ? el.offsetTop : box.current!.offsetHeight);
        }
      }}
      onDropCapture={(ev) => {
        if (!change) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.dataTransfer.files.length)
          files?.(Array.from(ev.dataTransfer.files));
        else if (from.current >= 0) move(from.current, target(ev.clientY));
        from.current = -1;
        B(undefined);
      }}
    >
      {change && (
        <div className="blockTools row">
          {tools.map(([title, Icon, fn, mark]) => (
            <button
              type="button"
              key={title}
              title={title}
              aria-pressed={!!mark && !!e?.isActive(mark)}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={fn}
            >
              <Icon />
            </button>
          ))}
          <button
            type="button"
            title="Insert table"
            onClick={() => commands[0][2]()}
          >
            <Table2 />
          </button>
          {e?.isActive("table") && (
            <>
              <button
                type="button"
                title="Add row"
                onClick={() => e.chain().focus().addRowAfter().run()}
              >
                + Row
              </button>
              <button
                type="button"
                title="Add column"
                onClick={() => e.chain().focus().addColumnAfter().run()}
              >
                + Column
              </button>
              <button
                type="button"
                onClick={() => e.chain().focus().deleteTable().run()}
              >
                Delete table
              </button>
            </>
          )}
          <div className="grow" />
          <label className="row fileAdd">
            <Paperclip />
            Attach
            <input
              ref={upload}
              type="file"
              multiple
              hidden
              onChange={(ev) => {
                files?.(Array.from(ev.target.files || []));
                ev.target.value = "";
              }}
            />
          </label>
        </div>
      )}
      <div
        className="blockSurface"
        onMouseMove={(ev) => {
          if (!change || from.current >= 0) return;
          const els = blocks();
          const i = els.findIndex(
            (el) => el.getBoundingClientRect().bottom >= ev.clientY,
          );
          if (i >= 0 && (i !== grip.i || els[i].offsetTop !== grip.y))
            G({ i, y: els[i].offsetTop });
        }}
      >
        {change && (
          <div className="blockGrip row" style={{ top: grip.y }}>
            <button
              type="button"
              title="Insert paragraph"
              onClick={() => {
                if (!e) return;
                let p = 0;
                for (let i = 0; i <= grip.i && i < e.state.doc.childCount; i++)
                  p += e.state.doc.child(i).nodeSize;
                e.chain()
                  .insertContentAt(p, { type: "paragraph" })
                  .focus(p + 1)
                  .run();
              }}
            >
              <Plus />
            </button>
            <button
              type="button"
              draggable
              title="Drag block or heading section"
              onDragStart={(ev) => {
                from.current = grip.i;
                ev.dataTransfer.setData("text/plain", "Move block");
                ev.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                from.current = -1;
                B(undefined);
              }}
            >
              <GripVertical />
            </button>
          </div>
        )}
        {bar !== undefined && <i className="dropRule" style={{ top: bar }} />}
        <div ref={box} />
        {!!options.length && (
          <div className="slashList" popover="manual" ref={slashMenu}>
            {options.map(([label, Icon], i) => (
              <button
                type="button"
                key={label}
                aria-pressed={i === index}
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={() => insert(i)}
              >
                <Icon />
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
