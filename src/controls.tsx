import { searchText } from "./search";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  Check,
  Mic,
  Search,
  Square,
  Flower,
  Orbit,
} from "lucide-react";
import { models, efforts } from "./choices";
import type { Chat as Thread } from "./state";
export function Pop({
  title,
  label,
  children,
  wide = false,
  cls = "",
}: {
  title: string;
  label: ReactNode;
  children: (close: () => void) => ReactNode;
  wide?: boolean;
  cls?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        className={cls}
        aria-haspopup="dialog"
        title={title}
        aria-label={title}
        onClick={(e) => {
          const el = ref.current!,
            r = e.currentTarget.getBoundingClientRect();
          if (el.matches(":popover-open")) {
            el.hidePopover();
            return;
          }
          el.showPopover();
          const above = r.top > innerHeight - r.bottom;
          Object.assign(el.style, {
            left:
              Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 12)) +
              "px",
            maxHeight:
              (above ? r.top - 16 : innerHeight - r.bottom - 16) + "px",
            top: above ? "auto" : r.bottom + 6 + "px",
            bottom: above ? innerHeight - r.top + 6 + "px" : "auto",
          });
          el.querySelector("input")?.focus();
        }}
      >
        {label}
        <ChevronDown />
      </button>
      <div
        ref={ref}
        popover="auto"
        role="dialog"
        aria-label={title}
        className={"shedPop" + (wide ? " modelsPop" : "")}
      >
        {children(() => ref.current?.hidePopover())}
      </div>
    </>
  );
}
export function AgentControl({
  c,
  refresh,
}: {
  c: Thread;
  refresh: () => void;
}) {
  const [search, S] = useState("");
  const choice = c.choices[c.agent] || {},
    agent = c.agent ? "Claude Code" : "Codex";
  return (
    <Pop
      title="Agent and model"
      wide
      cls="agentPill"
      label={
        <>
          {c.agent ? <Flower /> : <Orbit />}
          <span>{choice.model || agent}</span>
          <small>{choice.effort || "Auto"}</small>
        </>
      }
    >
      {(close) => (
        <>
          <label className="row modelSearch">
            <Search />
            <input
              placeholder="Find agent or model..."
              value={search}
              onChange={(e) => S(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter")
                  e.currentTarget
                    .closest(".modelsPop")
                    ?.querySelector<HTMLButtonElement>(".modelOption")
                    ?.click();
              }}
            />
          </label>
          <div className="modelList">
            {models.map((group, i) => {
              const provider = i ? "Claude Code" : "Codex",
                rows = ["", ...group].filter((x) =>
                  searchText(provider + " " + (x || "default"), search),
                );
              return rows.length ? (
                <section key={i}>
                  <strong className="row">
                    {i ? <Flower /> : <Orbit />}
                    {provider}
                  </strong>
                  {rows.map((model) => (
                    <button
                      key={model}
                      className="modelOption"
                      aria-pressed={
                        i === c.agent && model === (choice.model || "")
                      }
                      onClick={() => {
                        c.agent = i;
                        c.choices[i] = { ...c.choices[i], model };
                        S("");
                        refresh();
                        close();
                      }}
                    >
                      {model || provider + " default"}
                      {i === c.agent && model === (choice.model || "") && (
                        <Check />
                      )}
                    </button>
                  ))}
                </section>
              ) : null;
            })}
          </div>
          <div className="efforts">
            <small>Reasoning effort / {agent}</small>
            <div className="row seg">
              {["", ...efforts].map((effort, i) => (
                <button
                  key={i}
                  aria-pressed={(choice.effort || "") === effort}
                  onClick={() => {
                    c.choices[c.agent] = { ...choice, effort };
                    refresh();
                  }}
                >
                  {["Auto", "Low", "Medium", "High", "XHigh"][i]}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </Pop>
  );
}
type Speech = {
  start: () => void;
  stop: () => void;
  abort: () => void;
  continuous: boolean;
  lang: string;
  onresult: (e: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void;
  onend: () => void;
  onerror: (e: { error: string }) => void;
};
export function Voice({
  c,
  refresh,
  focus,
}: {
  c: Thread;
  refresh: () => void;
  focus: () => void;
}) {
  const [record, R] = useState(false),
    [message, M] = useState(""),
    ref = useRef<Speech | null>(null);
  useEffect(
    () => () => {
      const s = ref.current;
      ref.current = null;
      s?.abort();
    },
    [],
  );
  function start() {
    focus();
    if (ref.current) {
      ref.current.stop();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => Speech;
      webkitSpeechRecognition?: new () => Speech;
    };
    const Engine = w.SpeechRecognition || w.webkitSpeechRecognition;
    const fallback =
      "Use system dictation in the message field (Windows + H on Windows).";
    if (!Engine) {
      M(fallback);
      return;
    }
    try {
      const s = (ref.current = new Engine());
      s.continuous = true;
      s.lang = navigator.language;
      s.onresult = (e) => {
        if (ref.current !== s) return;
        for (let i = e.resultIndex; i < e.results.length; i++)
          if (e.results[i].isFinal)
            c.draft = [c.draft, e.results[i][0].transcript.trim()]
              .filter(Boolean)
              .join(" ");
        refresh();
      };
      s.onend = () => {
        if (ref.current === s) {
          ref.current = null;
          R(false);
        }
      };
      s.onerror = (e) => {
        if (ref.current === s) {
          M("Dictation unavailable (" + e.error + "). " + fallback);
          R(false);
          ref.current = null;
        }
      };
      s.start();
      M("");
      R(true);
    } catch {
      ref.current = null;
      M(fallback);
    }
  }
  return (
    <>
      <button
        className={record ? "listening" : ""}
        title={
          record
            ? "Stop dictation"
            : "Dictate / browser speech service may process audio"
        }
        onClick={start}
      >
        {record ? <Square /> : <Mic />}
      </button>
      {(record || message) && (
        <button
          className="voiceInfo"
          onClick={() => (record ? start() : M(""))}
        >
          {record ? "Listening / stop" : message + " x"}
        </button>
      )}
    </>
  );
}
