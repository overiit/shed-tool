import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

export const fileHelp = [
  "shed files [FOLDER] [--json]",
  "shed read PATH [START [END]] [--json]   Numbered lines, inclusive from 1",
  "shed search QUERY [FOLDER] [--regex] [--case-sensitive] [--json]",
  "shed edit [--dry-run] [JSON|-]          Default input is stdin",
  '  [{"path":"file","old":"before","new":"after","count":1},{"path":"new.txt","create":"text"}]',
  "Use workspace-relative paths with /. Edits are ordered and exact. Count defaults to one.",
].join("\n");

async function stdin() {
  const chunks: Buffer[] = [];
  let size = 0;
  if (process.stdin.isTTY) throw Error("Pipe a JSON array to shed edit.");
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw Error("Edit input exceeds 8 MiB.");
    chunks.push(chunk);
  }
  return new TextDecoder("utf8", { fatal: true }).decode(Buffer.concat(chunks));
}

function line(value: string) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error("Use positive line numbers.");
  return Number(value);
}
export async function fileCommand(worker: string, cmd: string, args: string[]) {
  const { values: v, positionals: p } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      ...(cmd === "edit" ? { "dry-run": { type: "boolean" as const } } : {}),
      ...(cmd === "search"
        ? {
            regex: { type: "boolean" as const },
            "case-sensitive": { type: "boolean" as const },
          }
        : {}),
    },
  });
  if (v.help) return console.log(fileHelp);
  const body: Record<string, unknown> = {};
  let start = 1,
    end: number | undefined;
  switch (cmd) {
    case "read":
      if (!p[0] || p.length > 3) throw Error(fileHelp);
      body.path = p[0];
      if (p.length > 1) start = line(p[1]);
      if (p.length > 2) end = line(p[2]);
      if (end !== undefined && end < start)
        throw Error("End must be at least START.");
      break;
    case "search":
      if (!p[0] || p.length > 2) throw Error(fileHelp);
      body.query = p[0];
      body.regex = v.regex;
      body.sensitive = v["case-sensitive"];
      body.folder = p[1];
      break;
    case "files":
      if (p.length > 1) throw Error(fileHelp);
      body.folder = p[0];
      break;
    case "edit": {
      if (p.length > 1) throw Error(fileHelp);
      if (process.env.SHED_READ_ONLY === "1")
        throw Error("This session is read-only.");
      const raw = p[0] === undefined || p[0] === "-" ? await stdin() : p[0];
      try {
        body.edits = JSON.parse(raw);
      } catch {
        throw Error("Invalid JSON. Pipe an array of edits on stdin.");
      }
      body.dryRun = !!v["dry-run"];
      break;
    }
  }
  const result = spawnSync(
    worker,
    [
      "--repo",
      process.env.SHED_WORKSPACE || process.cwd(),
      "--local",
      "--editor",
      cmd,
    ],
    {
      input: JSON.stringify(body),
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (result.error)
    throw Error(
      "Cannot run shed-agent. Check shed doctor. " + result.error.message,
    );
  if (result.status !== 0) {
    let message;
    try {
      message = JSON.parse(result.stdout).error;
    } catch {}
    throw Error(message || result.stderr || "Native editor failed.");
  }
  const data = JSON.parse(result.stdout);
  if (cmd === "read") {
    const lines = (data as string).split("\n");
    if (lines.at(-1) === "") lines.pop();
    const selected = lines.slice(start - 1, end);
    if (v.json)
      return console.log(
        JSON.stringify({
          path: p[0],
          start,
          total: lines.length,
          text:
            selected.join("\n") +
            (selected.length &&
            (start - 1 + selected.length < lines.length || data.endsWith("\n"))
              ? "\n"
              : ""),
        }),
      );
    selected.forEach((s, i) =>
      console.log(start + i + "\t" + s.replace(/\r$/, "")),
    );
  } else if (v.json || cmd === "edit") console.log(JSON.stringify(data));
  else if (cmd === "files") {
    if (data.length) console.log(data.join("\n"));
  } else {
    for (const hit of data.hits)
      console.log(
        hit.path + ":" + hit.line + ":" + (hit.column + 1) + ": " + hit.text,
      );
    if (data.limited)
      console.error(
        "Results truncated at 500 lines. Narrow the query or folder.",
      );
  }
}
