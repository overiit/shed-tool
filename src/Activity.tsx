import { useState } from "react";
import {
  Terminal,
  CircleCheck,
  CircleAlert,
  LoaderCircle,
  Wrench,
  Network,
  Image,
  Files,
} from "lucide-react";
import { Usage } from "./usage";
import type { EventLine, Message } from "./state";
import { JsonTree } from "./JsonTree";

export function mergeActivity(events: EventLine[]) {
  const rows: EventLine[] = [];
  const positions = new Map<string, number>();
  for (const e of events) {
    const key =
      e.callId && e.type !== "subagent"
        ? e.callId + "-" + (e.type === "media" ? e.text : e.type)
        : "";
    const index = key ? positions.get(key) : undefined;
    if (index === undefined) {
      if (key) positions.set(key, rows.length);
      rows.push({ ...e });
    } else {
      const prev = rows[index];
      rows[index] = {
        ...prev,
        ...e,
        text: prev.text.length > e.text.length ? prev.text : e.text,
        detail: e.detail || prev.detail,
      };
    }
  }
  return rows;
}
export function activityLabel(e: EventLine) {
  const cmd = e.text
    .replace(
      /^.*?(?:pwsh|powershell|cmd)(?:\.exe)?["']?\s+(?:-\w+\s+)*?(?:-Command|-c|\/c)\s+/i,
      "",
    )
    .replace(/^(['"])([\s\S]*)\1$/, "$2");
  const label = cmd.replace(/'\s*"'\s*"/g, "").trim();
  if (e.type === "tool") {
    const shell = label
      .replace(/^Bash\s+/i, "")
      .replace(
        /^(?:\/\S*\/)?(?:ba|z|da)?sh\s+-\w*c\s+(['"])([\s\S]*)\1$/i,
        "$2",
      );
    const operation = shell.match(
      /^(?:&\s*)?(?:["'][^"'\n]*[\\/]|[^\s|]*[\\/])?shed(?:\.exe)?["']?\s+(read|search|files|edit)\b(.*)/i,
    );
    if (operation || /\|\s*shed(?:\.exe)?\s+edit\b/i.test(shell)) {
      const action = operation?.[1].toLowerCase() ?? "edit";
      const args = operation?.[2].trim() ?? "";
      const summary =
        action === "edit"
          ? /\bshed(?:\.exe)?["']?\s+edit\s+--dry-run\b/i.test(shell)
            ? "Validate edits"
            : "Edit files"
          : (action === "files"
              ? "List files"
              : action === "read"
                ? "Read"
                : "Search") +
            " " +
            args;
      return { type: "File", label: summary.trim() };
    }
  }
  const type =
    e.type === "runner"
      ? "Runner"
      : e.type === "subagent"
        ? "Delegate"
        : e.type === "media"
          ? "Preview"
          : e.type === "error"
            ? "Error"
            : e.type === "warning"
              ? "Notice"
              : /image_generation|Generate image/i.test(label)
                ? "Image"
                : e.exitCode != null ||
                    cmd !== e.text ||
                    /^(Bash|cargo |bun |node |git |pwsh |godot )/i.test(label)
                  ? "Shell"
                  : /^(read|write|edit|add|update|delete)\s/i.test(label)
                    ? "File"
                    : "Tool";
  return { label, type };
}
export function currentActivity(message: Message) {
  const events = mergeActivity(
    message.events.filter((e) => !e.usage && e.type !== "update"),
  );
  const running = events.findLast((e) =>
    ["running", "in_progress", "started"].includes(e.status || ""),
  );
  const latest = running ?? events.at(-1);
  if (!latest)
    return message.text ? "Writing a reply" : "Starting " + message.author;
  const { type, label } = activityLabel(latest);
  if (latest.type === "error" || latest.status === "failed" || latest.exitCode)
    return label;
  if (!running && message.text) return "Writing a reply";
  if (type === "Image")
    return running ? "Generating an image" : "Checking the image";
  if (type === "Preview") return "Preparing a preview";
  if (type === "Delegate") return "Working with a subagent";
  if (/^(rg |git grep |Select-String )/i.test(label))
    return "Searching project files";
  if (/^(git status|git diff|git log)/i.test(label))
    return "Checking repository changes";
  if (/^(cargo test|bun test|npm test|pytest)/i.test(label))
    return "Running tests";
  if (/^(cargo build|bun run build|npm run build)/i.test(label))
    return "Building the project";
  if (/^(read |Get-Content |cat )/i.test(label))
    return label.replace(/^\S+ /, "Reading ");
  if (/^(edit |write |update )/i.test(label))
    return label.replace(/^\S+ /, "Editing ");
  if (type === "Shell") return "Running a command";
  return label;
}
function Body({ value }: { value: string }) {
  const parsed = (() => {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  })();
  return parsed && typeof parsed === "object" ? (
    <JsonTree value={parsed} />
  ) : (
    <pre>{value}</pre>
  );
}
function Call({ e, working }: { e: EventLine; working: boolean }) {
  const { label, type } = activityLabel(e);
  const Icon =
    type === "Shell"
      ? Terminal
      : type === "Image" || type === "Preview"
        ? Image
        : type === "Delegate"
          ? Network
          : type === "File"
            ? Files
            : Wrench;
  const interrupted =
    !working && ["running", "in_progress", "started"].includes(e.status || "");
  const failed =
    interrupted ||
    e.type === "error" ||
    ["failed", "error", "interrupted", "cancelled", "canceled"].includes(
      e.status || "",
    ) ||
    !!e.exitCode;
  const live =
    working && ["running", "in_progress", "started"].includes(e.status || "");
  const State = failed ? CircleAlert : live ? LoaderCircle : CircleCheck;
  return (
    <details className="toolRow" data-kind={type}>
      <summary title={label}>
        <Icon />
        <b>{type}</b>
        <span>{label}</span>
        <State
          className={failed ? "toolError" : live ? "toolSpin" : "toolOk"}
        />
      </summary>
      <div className="toolDetail">
        <small>
          {interrupted
            ? "Completion unconfirmed"
            : live
              ? "In progress"
              : e.status || type}
          {e.exitCode != null ? " / Exit " + e.exitCode : ""}
        </small>
        <pre>{label}</pre>
        {e.detail ? (
          <Body value={e.detail} />
        ) : live ? (
          <small>Waiting for provider output</small>
        ) : null}
        {e.text !== label && (
          <details>
            <summary>Original command</summary>
            <pre>{e.text}</pre>
          </details>
        )}
      </div>
    </details>
  );
}
export function Activity({ message }: { message: Message }) {
  const [expanded, toggle] = useState(false);
  const rows = mergeActivity(message.events.filter((e) => e.type !== "update"));
  const active = message.state === "working";
  const actions = rows.filter((e) => !e.usage);

  const failures = actions.filter(
    (e) =>
      e.type === "error" ||
      ["failed", "error"].includes(e.status || "") ||
      !!e.exitCode,
  ).length;
  const previews = actions.filter((e) => e.type === "media").length;
  const calls = actions.length - previews;
  const summary = [
    calls && calls + (calls === 1 ? " action" : " actions"),
    previews && previews + (previews === 1 ? " preview" : " previews"),
  ]
    .filter(Boolean)
    .join(" / ");
  if (!rows.length && !active) return null;
  return (
    <details
      className="activity"
      onToggle={(e) => {
        if (e.target === e.currentTarget) toggle(e.currentTarget.open);
      }}
    >
      <summary>
        {active && <LoaderCircle className="toolSpin" />}
        <span>
          {message.remoteAction
            ? "Runner log"
            : active
              ? currentActivity(message)
              : summary || "Usage"}
        </span>
        {active && <small>{summary || "Live"}</small>}
        {!!failures && (
          <small className="actionFailures">
            <CircleAlert />
            {failures} failed
          </small>
        )}
      </summary>
      {expanded &&
        rows.map((e, i) =>
          e.usage ? (
            <Usage key={i} report={e.usage} />
          ) : (
            <Call key={i} e={e} working={active} />
          ),
        )}
    </details>
  );
}
