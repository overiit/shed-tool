import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Download,
  CodeXml,
  Terminal,
  Gamepad2,
  GitBranch,
  Archive,
  ChartColumn,
  Boxes,
  Database,
  Folder,
  Keyboard,
  ListChecks,
  LayoutGrid,
  Monitor,
  Palette,
  Play,
  Plug,
  Square,
  Server,
  Settings2,
  Share2,
  ShieldCheck,
  Users,
} from "lucide-react";
import { call } from "./native";
import { Accounts } from "./Accounts";
import {
  profiles,
  canDiscover,
  suggestions,
  previewScript,
  scriptKey,
  type Suggestion,
} from "./project-profile";
import { Pop } from "./controls";
import type { Entry } from "./state";
import { searchText } from "./search";
import { defaultSetup, projectSetup, setupPrompts } from "./prompts";
import { promptAttachment } from "./files";
import type { Attachment } from "./media";

const sections = [
  ["Settings", Settings2, "Personal"],
  ["AI accounts", Plug],
  ["Usage history", ChartColumn],
  ["Updates", Download],
  ["Change license", ShieldCheck],
  ["Project setup", LayoutGrid, "Project"],
  ["Files and assets", Folder],
  ["Archived items", Archive],
  ["Extensions", Boxes],
  ["Team sync", Users, "Collaboration"],
  ["Host sync", Database],
  ["Runners", Server],
  ["Design system", Palette, "Development"],
] as const;
export const isPreference = (page: string) =>
  sections.some(([key]) => page === key);

export function Preferences({
  locked,
  page,
  select,
  children,
}: {
  locked?: boolean;
  page: string;
  select: (p: string) => void;
  children: ReactNode;
}) {
  return (
    <section className="settingsSplit">
      <nav aria-label="Settings categories">
        {sections.map(([key, Icon, group]) => (
          <div key={key}>
            {group && <small>{group}</small>}
            <button
              disabled={locked}
              aria-current={page === key ? "page" : undefined}
              onClick={() => select(key)}
            >
              <Icon />
              {key === "Settings" ? "General" : key}
            </button>
          </div>
        ))}
      </nav>
      <div key={page} className="prefBody">
        <h2>{page === "Settings" ? "General" : page}</h2>
        {children}
      </div>
    </section>
  );
}
export function General({ project }: { project: string }) {
  const [skip, setSkip] = useState(
    localStorage.getItem("shed.closeWithoutAsking") === "1",
  );
  return (
    <>
      <div className="prefLine">
        <Monitor />
        <div>
          <strong>Current project</strong>
          <small>{project}</small>
        </div>
      </div>
      <div className="prefLine">
        <ShieldCheck />
        <div>
          <strong>Use of Shed</strong>
          <small>{localStorage.getItem("shed.mode")}</small>
        </div>
      </div>
      <label className="prefLine">
        <Keyboard />
        <div>
          <strong>Close chats without asking</strong>
          <small>
            Applies to the close button and middle click. Closed chats remain in
            Chat options.
          </small>
        </div>
        <input
          type="checkbox"
          checked={skip}
          onChange={(e) => {
            setSkip(e.target.checked);
            localStorage.setItem(
              "shed.closeWithoutAsking",
              e.target.checked ? "1" : "0",
            );
          }}
        />
      </label>
    </>
  );
}
const readPackage = (root: string) =>
  call<string>("assets", root, "readText", { path: "package.json" });

function ScriptLines({ lines }: { lines: string[] }) {
  return (
    <div className="scriptLines">
      {lines.map((line) => (
        <small key={line}>{line}</small>
      ))}
    </div>
  );
}

export function ScriptReview({
  root,
  command,
  branch,
}: {
  root: string;
  command: string;
  branch: string;
}) {
  const name = scriptKey(command);
  return name ? (
    <ScriptSnapshot
      key={JSON.stringify([root, name, branch])}
      root={root}
      name={name}
      branch={branch}
    />
  ) : null;
}

function ScriptSnapshot({
  root,
  name,
  branch,
}: {
  root: string;
  name: string;
  branch: string;
}) {
  const [lines, set] = useState<string[]>();
  const [error, warn] = useState("");
  const [version, refresh] = useState(0);
  useEffect(() => {
    let current = true;
    const timeout = setTimeout(() => {
      void readPackage(root)
        .then((text) => previewScript(name, text))
        .then((value) => {
          if (current) set(value);
        })
        .catch((e) => {
          if (current)
            warn(
              e instanceof Error
                ? e.message
                : "Cannot read package.json. Check the command before running it.",
            );
        });
    }, 120);
    return () => {
      current = false;
      clearTimeout(timeout);
    };
  }, [version, root, name]);
  return (
    <section className="scriptReview" aria-label="Package script">
      <div className="row">
        <strong className="grow">package.json{branch && " / " + branch}</strong>
        <button
          disabled={!lines && !error}
          onClick={() => {
            set(undefined);
            warn("");
            refresh((n) => n + 1);
          }}
        >
          Refresh
        </button>
      </div>
      <div aria-live="polite">
        {error ? (
          <small role="alert">{error}</small>
        ) : lines ? (
          <ScriptLines lines={lines} />
        ) : (
          <small>Reading script...</small>
        )}
      </div>
      <small>
        Hooks depend on the package manager. Shortcuts run the script as it
        exists at launch, even if it changes.
      </small>
    </section>
  );
}
type LocalSetup = {
  root: string;
  paths: string[];
  entries: Entry[];
  save: (items: Suggestion[]) => Promise<void>;
  back?: boolean;
  notify?: (message: string) => void;
};
function LocalActions({
  local,
  skip,
}: {
  local: LocalSetup;
  skip: () => void;
}) {
  const { root, paths, entries } = local;
  const kinds = useMemo(() => profiles(paths), [paths]);
  const [items, setItems] = useState<Suggestion[]>();
  const [checked, select] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const saved = (command: string) =>
    entries.some(
      (e) => e.type === "action" && !e.deleted && e.body.trim() === command,
    );
  const picked =
    items?.filter(
      (item) => !saved(item.command) && checked.includes(item.command),
    ) ?? [];
  const inspect = async (recheck = false) => {
    setLoading(true);
    setError("");
    const next: Suggestion[] = [];
    const errors: string[] = [];
    const notices: string[] = [];
    let packageFailed = false;
    for (const kind of kinds) {
      try {
        const text = kind === "JavaScript" ? await readPackage(root) : "";
        next.push(
          ...suggestions(kind, paths, text, (notice) => notices.push(notice)),
        );
      } catch (e) {
        if (kind === "JavaScript") packageFailed = true;
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }
    if (!active.current) return;
    if (
      recheck &&
      picked.length &&
      picked.every((item) =>
        next.some(
          (action) =>
            action.command === item.command &&
            JSON.stringify(action.scripts) === JSON.stringify(item.scripts),
        ),
      )
    ) {
      try {
        await local.save(picked);
      } catch (e) {
        const message = "Could not save actions. " + String(e);
        if (active.current) setError(message);
        else local.notify?.(message);
      } finally {
        setLoading(false);
      }
      return;
    }
    if (recheck && packageFailed) {
      setError([...errors, ...notices].join(" "));
      setLoading(false);
      return;
    }
    if (recheck)
      errors.unshift("The commands changed. Review them again before saving.");
    select([]);
    setItems(next);
    setError([...errors, ...notices].join(" "));
    setLoading(false);
  };
  return (
    <>
      <p>
        {items?.length
          ? "Choose local actions to save. Nothing runs or gets shared."
          : kinds.includes("JavaScript")
            ? "Read package.json to find development, build and test commands."
            : "Use project files to suggest build and test commands."}{" "}
        {!items?.length &&
          "This stays on your computer. Nothing runs during setup."}
      </p>
      {error && <p role="alert">{error}</p>}
      {!!items?.length && (
        <>
          <div className="setupCount row">
            <strong className="grow">Available commands</strong>
            <small role="status">
              {picked.length} selected / {items.length} found
            </small>
          </div>
          <div
            className="setupOptions"
            role="group"
            aria-label="Available commands"
          >
            {items.map(({ command, title, scripts }, i) => {
              const exists = saved(command);
              return (
                <label key={command} className="prefLine">
                  <input
                    type="checkbox"
                    aria-label={title}
                    aria-describedby={"setup-command-" + i}
                    disabled={exists || loading}
                    checked={exists || checked.includes(command)}
                    onChange={(event) =>
                      select(
                        event.target.checked
                          ? [...checked, command]
                          : checked.filter((value) => value !== command),
                      )
                    }
                  />
                  <div id={"setup-command-" + i}>
                    <div className="row wrap">
                      <strong className="grow">
                        {title}
                        {exists ? " (already saved)" : ""}
                      </strong>
                      <code>{command}</code>
                    </div>
                    {scripts && <ScriptLines lines={scripts} />}
                  </div>
                </label>
              );
            })}
          </div>
          <small>
            Review commands before running.{" "}
            {kinds.includes("JavaScript") &&
              "Scripts come from package.json. Hooks depend on the package manager."}
          </small>
        </>
      )}
      {items?.length === 0 && (
        <p role="status">
          No standard commands found at the project root. Add one under Project
          actions or ask an agent to inspect the project.
        </p>
      )}
      <footer className="row">
        <button onClick={skip}>{local.back ? "Back" : "Skip setup"}</button>
        <div className="grow" />
        <button
          className={items ? "" : "primary"}
          onClick={() => void inspect()}
          disabled={loading}
        >
          {loading ? "Reading..." : items ? "Check again" : "Find actions"}
        </button>
        {!!items?.length && (
          <button
            className="primary"
            disabled={!picked.length || loading}
            onClick={() => void inspect(true)}
          >
            Save selected
          </button>
        )}
      </footer>
    </>
  );
}
export function ProjectSetup({
  local,
  project,
  submit,
  skip,
}: {
  local?: LocalSetup;
  project: string;
  submit: (value: Attachment) => void;
  skip: () => void;
}) {
  const [picked, set] = useState(defaultSetup);
  const [agent, chooseAgent] = useState(false);
  const [accounts, showAccounts] = useState(false);
  const kinds = useMemo(() => profiles(local?.paths ?? []), [local?.paths]);
  const kind = kinds[0];
  const game = ["Godot", "Unity", "Unreal"].includes(kind);
  const offline = local && canDiscover(kinds);
  return (
    <section className="projectSetup">
      <h3>Get started with {project}</h3>
      {offline && (
        <div className="row wrap setupChoice">
          <small className="grow">
            {kinds
              .map((k) =>
                k === "JavaScript" && local.paths.includes("tsconfig.json")
                  ? "TypeScript"
                  : k,
              )
              .join(" / ")}{" "}
            project
          </small>
          <div
            className="taskSwitch row"
            role="group"
            aria-label="Setup method"
          >
            <button aria-pressed={!agent} onClick={() => chooseAgent(false)}>
              On this computer
            </button>
            <button aria-pressed={agent} onClick={() => chooseAgent(true)}>
              Ask an agent
            </button>
          </div>
        </div>
      )}
      {offline && !agent ? (
        <LocalActions
          key={JSON.stringify([local.root, kinds])}
          local={local}
          skip={skip}
        />
      ) : (
        <>
          <p>
            {game ? kind + " game. " : ""}Choose what to inspect. Review the
            attached prompt and pick your agent before starting a new workspace.
          </p>
          {local && (
            <div className="setupAccounts">
              <button
                type="button"
                className="outline"
                aria-expanded={accounts}
                onClick={() => showAccounts(!accounts)}
              >
                <Plug />
                {accounts ? "Hide agent setup" : "Check agent setup"}
              </button>
              {accounts && <Accounts key={local.root} root={local.root} />}
            </div>
          )}
          {setupPrompts.map(({ title }, i) => (
            <label className="prefLine" key={title}>
              <input
                type="checkbox"
                checked={picked.includes(i)}
                onChange={() => {
                  chooseAgent(true);
                  set(
                    picked.includes(i)
                      ? picked.filter((x) => x !== i)
                      : [...picked, i],
                  );
                }}
              />
              <strong>{title}</strong>
            </label>
          ))}
          <footer className="row">
            <button onClick={skip}>Skip setup</button>
            <div className="grow" />
            <button
              className="primary"
              disabled={!picked.length}
              onClick={() => submit(promptAttachment(projectSetup(picked)))}
            >
              Continue to workspace
            </button>
          </footer>
        </>
      )}
    </section>
  );
}
export function ShareGuide({
  connected,
  owner,
  select,
}: {
  connected: boolean;
  owner: boolean;
  select: (page: string) => void;
}) {
  return (
    <section className="shareGuide">
      <h3>Share this project</h3>
      <p>
        Git carries committed changes. Team sync carries conversations, tasks,
        documents and media.
        {!connected && " Connect to share an exported build with playtesters."}
      </p>
      <ol>
        <li>
          Push your branch and give your teammate access to the Git remote or a
          copy of the repository.
        </li>
        <li>
          {connected
            ? owner
              ? "In Team sync, create a one-time server invitation. Send the link privately."
              : "Ask the server owner for a one-time invitation."
            : "Connect to a sync server or host one. Other devices need an HTTPS address that reaches this server."}
        </li>
        <li>
          With a server key, teammates can choose Server projects, add the
          server and select this repository. Open Team work to see shared
          workspaces and conversations.
        </li>
      </ol>
      <div className="row wrap">
        <button className="primary" onClick={() => select("Team sync")}>
          <Share2 />
          {connected && owner ? "Invite to server" : "Open Team sync"}
        </button>
        {!connected && (
          <button className="outline" onClick={() => select("Host sync")}>
            Host a server
          </button>
        )}
      </div>
    </section>
  );
}
export function WorkspaceTools({
  primary,
  compact,
  godot,
  launch,
  close,
}: {
  primary?: string;
  godot?: string;
  launch: (mode: string, path?: string) => unknown;
  close?: () => void;
  compact?: boolean;
}) {
  const open = (mode: string, path?: string) => () => {
    close?.();
    launch(mode, path);
  };
  const tools = [
    ...(primary ? [["primary", primary, GitBranch] as const] : []),
    ["folder", "Open workspace folder", Folder],
    ...(godot !== undefined
      ? [["godot", "Open in Godot", Gamepad2] as const]
      : []),
    ...(!compact || godot === undefined
      ? [["editor", "Open in editor", CodeXml] as const]
      : []),
    ["terminal", "Open in terminal", Terminal],
  ] as const;
  return (
    <>
      {tools.map(([mode, label, Icon]) => (
        <button
          type="button"
          key={mode}
          aria-label={label}
          title={compact ? label : undefined}
          onClick={open(mode, mode === "godot" ? godot : undefined)}
        >
          <Icon />
          {!compact && label}
        </button>
      ))}
    </>
  );
}

export function LaunchMenu({
  primary,
  workspace,
  standalone,
  quiet,
  trusted,
  running,
  items,
  godot,
  launch,
  review,
  more,
}: {
  primary?: string;
  workspace?: (close: () => void) => ReactNode;
  standalone?: boolean;
  quiet?: boolean;
  trusted?: (item: Entry) => boolean;
  running: (item: Entry) => boolean;
  items: Entry[];
  godot?: string;
  launch: (mode: string, path?: string) => unknown;
  review: (item: Entry) => void;
  more: () => void;
}) {
  const [q, Q] = useState("");
  const groups = new Map<string, Entry[]>();
  for (const item of items)
    if (
      item.type === "action" &&
      searchText(
        [item.title, item.body, item.actionGroup, item.actionTags].join(" "),
        q,
      )
    ) {
      const group = item.actionGroup || "Commands";
      groups.set(group, [...(groups.get(group) || []), item]);
    }
  return (
    <Pop
      title="Project actions"
      label={(standalone ?? godot === undefined) ? "Actions" : null}
      cls={quiet ? "outline launchMenu" : "primary launchMenu"}
    >
      {(close) => (
        <div className="launchList">
          {items.filter((x) => x.type === "action").length > 4 && (
            <input
              className="filterField"
              type="search"
              placeholder="Find actions or tags"
              value={q}
              onChange={(e) => Q(e.target.value)}
            />
          )}
          {!q && workspace?.(close)}
          {!q && (
            <WorkspaceTools
              primary={primary}
              godot={godot}
              launch={launch}
              close={close}
            />
          )}
          {[...groups].map(([group, list]) => (
            <section key={group}>
              <small>{group}</small>
              {list.map((item) => (
                <button
                  key={item.id}
                  title={item.body}
                  onClick={() => {
                    close();
                    review(item);
                  }}
                >
                  {running(item) ? (
                    <>
                      <Square />
                      Stop{" "}
                    </>
                  ) : trusted?.(item) ? (
                    <Play />
                  ) : (
                    <ListChecks />
                  )}
                  {item.title}
                  <small>{item.actionTags}</small>
                </button>
              ))}
            </section>
          ))}
          {q && !groups.size && <p>No actions found</p>}
          <button
            className="moreActions"
            onClick={() => {
              close();
              Q("");
              more();
            }}
          >
            <Settings2 />
            More actions
          </button>
        </div>
      )}
    </Pop>
  );
}

export function Hints() {
  const tip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = tip.current!;
    let timer = 0,
      active: HTMLElement | null = null;
    const hide = () => {
      clearTimeout(timer);
      active = null;
      if (node.matches(":popover-open")) node.hidePopover();
    };
    const enter = (e: Event) => {
      const button = (e.target as HTMLElement)?.closest<HTMLElement>(
        "[data-hint]",
      );
      if (button === active) return;
      hide();
      if (!button) return;
      active = button;
      timer = window.setTimeout(() => {
        if (!button.isConnected) return;
        node.textContent = button.dataset.hint || "";
        node.showPopover();
        const rect = button.getBoundingClientRect();
        node.style.left =
          Math.max(
            8,
            Math.min(
              innerWidth - node.offsetWidth - 8,
              rect.left + (rect.width - node.offsetWidth) / 2,
            ),
          ) + "px";
        node.style.top =
          (rect.top > node.offsetHeight + 12
            ? rect.top - node.offsetHeight - 8
            : rect.bottom + 8) + "px";
      }, 330);
    };
    document.addEventListener("pointerover", enter);
    document.addEventListener("focusin", enter);
    document.addEventListener("pointerdown", hide);
    window.addEventListener("blur", hide);
    document.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("pointerover", enter);
      document.removeEventListener("focusin", enter);
      document.removeEventListener("pointerdown", hide);
      window.removeEventListener("blur", hide);
      document.removeEventListener("scroll", hide, true);
    };
  }, []);
  return <div ref={tip} role="tooltip" className="shedHint" popover="manual" />;
}
