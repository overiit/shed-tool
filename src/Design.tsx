import { useState } from "react";
import { Specimens, Chips } from "./ui";
import {
  Search,
  GitBranch,
  Terminal,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import { ResponseText } from "./response";
import { CodePreview, EditorOpen } from "./code";
import { JsonTree } from "./JsonTree";
import { Usage } from "./usage";
import { Activity } from "./Activity";
import { RepoFiles } from "./files";
import { ProjectSetup, ShareGuide, LaunchMenu } from "./Preferences";
import { Switcher, Loading } from "./Navigation";
import { entry, lanes, type Message } from "./state";
import { searchText } from "./search";
import { Brand } from "./Brand";
import { describeVersion, VERSION } from "../sync/version";
const catalog = {
  Foundations: "Tokens, color, typography, spacing and icon sizes",
  Controls: "Buttons, validation, inputs and focus states",
  Composer: "Chat, models, effort, attachments, microphone and sending",
  "Tasks and documents": "Board stages, rich text, blocks, tables and uploads",
  "Layout and dialogs": "Resizable panels, confirmation and modal focus",
  Projects: "Switch project, onboarding and action menus",
  "Agent activity": "Tools, logs, status, usage, errors and JSON",
  "Rich replies": "Markdown, code, forms, charts and dependency graphs",
  "Files and assets": "Explorer, syntax, media chips and file types",
  "Version control": "Branch, changes, diff, checkpoint and conflict",
  Collaboration: "Invitations, connection, runners and compatibility",
  Terminal: "Tabs, commands and colored output",
  Loading: "Startup, restoration and progress",
};
const example = {
  command: "godot --headless --path . --quit",
  result: { files: ["kitchen.tscn", "light.gd"], duration: 1.6 },
};
const block = (kind: string, data: unknown) =>
  ["```shed-" + kind, JSON.stringify(data), "```"].join("\n");
const text = [
  "### Lighting check\nThe **night** scene is ready for review.",
  "```gdscript\nextends Node3D\nvar intensity = 0.8\n```",
  block("chart", {
    title: "Frame time in ms",
    type: "line",
    labels: ["Day", "Dusk", "Night"],
    values: [17, 15, 12],
  }),
  block("graph", {
    nodes: ["Kitchen", "Light", "Material"],
    edges: [
      ["Kitchen", "Light"],
      ["Light", "Material"],
    ],
  }),
  block("form", [
    { label: "Mood", options: ["Day", "Night"], value: "Day" },
    { label: "Shadows", type: "toggle", value: true },
  ]),
].join("\n\n");
const samples = [
  "counter.gd",
  "serve.wav",
  "kitchen.glb",
  "night.mp4",
  "shed.svg",
].map((name) => ({ name, url: name === "shed.svg" ? "/shed.svg" : "" }));
export function Design() {
  const [q, Q] = useState(""),
    [section, S] = useState("All"),
    [width, W] = useState("100%"),
    [bg, B] = useState("surface"),
    [revision, R] = useState(0),
    [mode, M] = useState("Preview");
  const entries = Object.entries(catalog).filter(([title, desc]) =>
    searchText(title + " " + desc, q),
  );
  const shown = (title: string) =>
    entries.some(([key]) => key === title) &&
    (section === "All" || title === section);
  return (
    <div className="lab">
      <div className="labTools">
        <label className="row">
          <Search />
          <input
            placeholder="Find components"
            aria-label="Find components"
            value={q}
            onChange={(e) => {
              Q(e.target.value);
              S("All");
            }}
          />
        </label>
        <select
          aria-label="Component group"
          value={section}
          onChange={(e) => S(e.target.value)}
        >
          <option>All</option>
          {entries.map(([key]) => (
            <option key={key}>{key}</option>
          ))}
        </select>
        <select
          aria-label="Preview width"
          value={width}
          onChange={(e) => W(e.target.value)}
        >
          <option value="100%">Fit</option>
          <option value="360px">360 px</option>
          <option value="600px">600 px</option>
        </select>
        <select
          aria-label="Preview surface"
          value={bg}
          onChange={(e) => B(e.target.value)}
        >
          {["surface", "bg", "side", "raised"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <button
          title="Reset preview"
          onClick={() => {
            R(revision + 1);
            Q("");
            S("All");
            W("100%");
            B("surface");
            M("Preview");
          }}
        >
          <RotateCcw />
        </button>
      </div>
      <div className="seg row">
        {["Preview", "States", "Index"].map((x) => (
          <button key={x} aria-pressed={mode === x} onClick={() => M(x)}>
            {x}
          </button>
        ))}
      </div>
      {entries.length === 0 && <p>No components match this search.</p>}
      {mode === "Index" ? (
        entries.map(([key, desc]) => (
          <button
            className="choice"
            key={key}
            onClick={() => {
              S(key);
              M("Preview");
            }}
          >
            <span className="grow">
              {key}
              <small>{desc}</small>
            </span>
            <ChevronRight />
          </button>
        ))
      ) : (
        <div
          className="labCanvas"
          key={revision}
          style={{ width, maxWidth: "100%", background: "var(--" + bg + ")" }}
        >
          <EditorOpen.Provider value={undefined}>
            <RepoFiles.Provider
              value={{
                branch: "design",
                items: () => [],
                include: () => {},
                removeImports: () => {},
              }}
            >
              {Object.keys(catalog)
                .slice(0, 5)
                .filter(shown)
                .map((title) => (
                  <Specimens section={title} key={title} />
                ))}
              <Stories shown={shown} states={mode === "States"} />
            </RepoFiles.Provider>
          </EditorOpen.Provider>
        </div>
      )}
    </div>
  );
}
function Stories({
  shown,
  states,
}: {
  shown: (key: string) => boolean;
  states: boolean;
}) {
  const [note, N] = useState(""),
    [shell, H] = useState(1),
    [online, O] = useState(false),
    [phase, P] = useState<Message["state"]>("working");
  const phases: Message["state"][] = [
    "working",
    "done",
    "failed",
    "interrupted",
  ];
  return (
    <>
      {shown("Foundations") && (
        <>
          <h2>Type and spacing</h2>
          <p>
            Body text / <small>Secondary label</small> /{" "}
            <code>kitchen.tscn</code>
          </p>
          <div className="row wrap">
            {[4, 8, 12, 16, 24, 32].map((n) => (
              <span
                key={n}
                style={{
                  borderLeft: n + "px solid var(--accent)",
                  paddingLeft: 4,
                }}
              >
                {n}
              </span>
            ))}
            <Brand agent={0} />
            <Brand agent={1} />
          </div>
        </>
      )}
      {shown("Tasks and documents") && (
        <div className="labCards">
          {lanes.map((l) => (
            <div key={l}>
              <small>{l}</small>
              <div className="boardItem">
                <strong>Lighting pass</strong>
                <span>Check the kitchen</span>
                <small>
                  <GitBranch />
                  night
                </small>
              </div>
            </div>
          ))}
        </div>
      )}
      {shown("Projects") && (
        <>
          <h2>Projects</h2>
          <div className="row wrap">
            <Switcher
              project="demo/kitchen"
              items={[
                { id: "demo/kitchen", path: "demo/kitchen" },
                {
                  id: "studio",
                  path: "demo/studio",
                  server: "https://studio.example.com",
                },
              ]}
              pick={N}
              more={() => N("Project picker")}
            />
            <LaunchMenu
              playing={false}
              running={() => false}
              items={[
                {
                  ...entry("action", "Debug build", "build"),
                  actionGroup: "Testing",
                },
              ]}
              launch={N}
              more={() => N("Actions")}
              review={(a) => N(a.title)}
            />
          </div>
          <ProjectSetup
            project="Kitchen"
            submit={(item) => N(item.name)}
            skip={() => N("Skipped")}
          />
        </>
      )}
      {shown("Agent activity") && (
        <>
          <h2>Agent activity</h2>
          <div className="row wrap">
            {phases.map((s) => (
              <button key={s} onClick={() => P(s)} aria-pressed={s === phase}>
                {s}
              </button>
            ))}
          </div>
          {(states ? phases : [phase]).map((state) => (
            <section key={state}>
              <small>{state}</small>
              <Activity
                message={{
                  id: "demo",
                  thread: "design",
                  branch: "night",
                  role: "assistant",
                  author: "Codex",
                  at: 0,
                  attachments: [],
                  text: "",
                  state,
                  events: [
                    {
                      id: "1",
                      type: "tool",
                      text: example.command,
                      status:
                        state === "failed"
                          ? "failed"
                          : state === "working"
                            ? "running"
                            : "completed",
                      exitCode: state === "failed" ? 1 : undefined,
                      detail: JSON.stringify(example),
                    },
                  ],
                }}
              />
            </section>
          ))}
          <JsonTree value={example} />
          <Usage report={{ input_tokens: 1450, output_tokens: 834 }} />
        </>
      )}
      {shown("Rich replies") && (
        <>
          <h2>Rich replies</h2>
          <ResponseText
            text={text}
            root=""
            apply={N}
            preview={(a) => N(a.name)}
          />
        </>
      )}
      {shown("Files and assets") && (
        <>
          <h2>Files and assets</h2>
          <Chips items={samples} show={(a) => N(a.name)} />
          <div style={{ height: 158, overflow: "auto" }}>
            <CodePreview
              path="counter.gd"
              text={
                'extends Node3D\n\n@export var enabled := true\nfunc _ready():\n    print("Counter ready")'
              }
            />
          </div>
        </>
      )}
      {shown("Version control") && (
        <>
          <h2>Version control</h2>
          <div className="row wrap">
            <GitBranch />
            night<small>2 files changed</small>
            <button className="outline" onClick={() => N("Restore checkpoint")}>
              Restore checkpoint
            </button>
            <button className="primary" onClick={() => N("Commit")}>
              Commit
            </button>
          </div>
          <pre className="labDiff">
            counter.gd{"\n"}
            <del>- var speed = 5</del>
            {"\n"}
            <ins>+ var speed = 6</ins>
          </pre>
          <p role="alert">Both branches changed this file.</p>
          <div className="row wrap">
            {["Keep current", "Use incoming", "Review"].map((k) => (
              <button key={k} className="outline" onClick={() => N(k)}>
                {k}
              </button>
            ))}
          </div>
        </>
      )}
      {shown("Collaboration") && (
        <>
          <h2>Collaboration</h2>
          <button className="outline" onClick={() => O(!online)}>
            {online ? "Connected" : "Local only"}
          </button>
          <p>{describeVersion(online ? VERSION : undefined)}</p>
          <ShareGuide connected={online} owner select={N} />
        </>
      )}
      {shown("Terminal") && (
        <>
          <h2>Terminal</h2>
          <div className="terminalPanel">
            <header className="row">
              {[1, 2].map((n) => (
                <div key={n} className="terminalPair">
                  <button aria-selected={shell === n} onClick={() => H(n)}>
                    <Terminal />
                    Shell {n}
                  </button>
                </div>
              ))}
            </header>
            <pre>
              {shell === 1 ? "$ git status" : "$ godot --version"}
              {"\n"}
              <span style={{ color: "#8dcea0" }}>
                {shell === 1 ? "Working tree clean" : "4.5.stable"}
              </span>
            </pre>
          </div>
        </>
      )}
      {shown("Loading") && <Loading label="Opening kitchen" />}
      {note && <output onClick={() => N("")}>{note}</output>}
    </>
  );
}
