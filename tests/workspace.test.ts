import { Workspace } from "../src/session";
import { totals } from "../src/usage";
import { MessageStream } from "../sync/stream";
import { test, expect } from "bun:test";
import { slug } from "../src/native";
import { searchPath, searchText, visibleFile, defaults } from "../src/search";
import { chatFor, blank, addChat } from "../src/state";
import { readFields } from "../src/suggestions";
import { responseText } from "../src/response";

test("workspace names avoid branch and namespace collisions", () => {
  expect(
    slug("Kitchen / Lighting!", ["Kitchen-lighting", "kitchen-lighting-2"]),
  ).toBe("kitchen-lighting-3");
  expect(slug("Kitchen", ["kitchen/test"])).toBe("kitchen-2");
  expect(slug(" ? ", [])).toBe("workspace");
});
test("search respects extension order and hidden paths", () => {
  expect(searchText("src/card-asd.gd", "card.gd")).toBe(true);
  expect(searchText("card.gd.uid", "card.gd")).toBe(true);
  expect(searchPath("art/card-asd.gd", "card.gd ext:gd -path:legacy")).toBe(
    true,
  );
  expect(searchPath("legacy/card.gd", "card.gd -path:legacy")).toBe(false);
  expect(
    searchText("table service", 'stage:"in progress" -dinner', {
      stage: "In progress",
    }),
  ).toBe(true);
  expect(searchText("guagd-card", "card.gd")).toBe(false);
  expect(
    visibleFile("card.gd.uid", {
      ...defaults,
      rules: [{ pattern: "\\.uid$", enabled: true }],
    }),
  ).toBe(false);
});
test("switching tabs and branches keeps drafts separate", () => {
  const p = blank();
  const chat = chatFor(p, "main");
  chat.draft = "Adjust shadows";
  const second = addChat(p, "main");
  expect(chatFor(p, "main")).toBe(second);
  expect(chatFor(p, "test").draft).toBe("");
  second.closed = true;
  expect(chatFor(p, "main").draft).toBe("Adjust shadows");
});
test("render validated controls only, preserve invalid responses for review", () => {
  const fields = JSON.stringify([
    { label: "Exposure", min: 0, max: 2, value: 1 },
  ]);
  expect(readFields(fields)).toHaveLength(1);
  expect(responseText("Test\nSHED_CONTROLS: " + fields)).toBe("Test");
  expect(
    readFields('[{"label":"Run","options":"bad","value":"bad"}]'),
  ).toHaveLength(0);
  expect(responseText("SHED_CONTROLS: invalid")).toBe("SHED_CONTROLS: invalid");
});

test("streamed and final activity omit private media paths", () => {
  const stream = new MessageStream();
  const path = ["C:", "Users", "private", "file.png"].join("/");
  const item = {
    role: "assistant",
    state: "working",
    text: "",
    events: [
      {
        id: "1",
        type: "media",
        path,
        text: "Read " + path,
      },
    ],
  };
  for (const state of ["working", "done"]) {
    item.state = state;
    const event = stream.capture(item).payload.events[0];
    expect(event.text).toBe("Read ~/file.png");
    expect(event).not.toHaveProperty("path");
  }
});

test("provider cache fields do not double count input", () => {
  expect(
    totals([
      { input_tokens: 100, cached_input_tokens: 70, output_tokens: 8 },
      {
        input_tokens: 10,
        cache_creation_input_tokens: 4,
        cache_read_input_tokens: 55,
        output_tokens: 12,
      },
    ]),
  ).toEqual({ input: 169, cached: 125, output: 20 });
});

test("home directory redaction keeps adjacent commands", () => {
  const stream = new MessageStream();
  const home = ["C:", "Users", "test"].join("\\");
  const text =
    "cd " +
    home +
    " && ls /home/bob && cat src/x && cd " +
    home.replaceAll("\\", "\\\\") +
    "\\\\src";
  const result = stream.capture({
    role: "assistant",
    text: "",
    events: [{ id: "1", type: "tool", text }],
  });
  expect(result.payload.events[0].text).toBe(
    "cd ~ && ls ~ && cat src/x && cd ~/src",
  );
});

test("redaction preserves repository paths and hides spaced home names", () => {
  const home = ["C:", "Users", "Example Person", "src"].join("\\");
  const relative = "src/home/index.tsx app/users/list/page.tsx";
  const text = relative + " Read " + home;
  const result = new MessageStream().capture({
    role: "assistant",
    text: "",
    events: [{ id: "1", type: "tool", text }],
  });
  expect(result.payload.events[0].text).toBe(relative + " Read ~/src");
});

test("home redaction handles WSL, Git Bash and separate command arguments", () => {
  const text = "cp /home/bob src/x && cp /c/Users/Jane/x /mnt/c/Users/Jane/y";
  const result = new MessageStream().capture({
    role: "assistant",
    text: "",
    events: [{ id: "1", type: "tool", text }],
  });
  expect(result.payload.events[0].text).toBe("cp ~ src/x && cp ~/x ~/y");
});

test("a delayed steering confirmation cannot stop a dispatched request", async () => {
  const p = blank();
  const c = addChat(p, "main");
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  const item = {
    ...c,
    id: "queued",
    root: "root",
    draft: "test",
    member: "before",
  };
  c.queue = [];
  let sent = 0;
  ws.send = async () => {
    sent++;
  };
  await ws.runQueued("root", c, item, true);
  expect(sent).toBe(0);
  c.queue = [item];
  await ws.runQueued("root", c, item);
  expect(sent).toBe(1);
  item.draft = "review";
  const remote = { ...item, target: "previous-runner" };
  c.queue = [remote];
  await expect(ws.runQueued("root", c, remote)).rejects.toThrow(
    "workspace, server or device changed",
  );
  expect(sent).toBe(1);
});

test("rejected handoff retries and edits stay local until shared", async () => {
  const p = blank();
  const ws = new Workspace(
    "root",
    p,
    () => {},
    () => {},
  );
  ws.save = () => {};
  let sequence = 0;
  ws.client = {
    config: { projectId: "team" },
    publish: async () => String(++sequence),
  } as unknown as NonNullable<Workspace["client"]>;
  for (const type of ["handoff", "task", "doc", "license"] as const) {
    ws.edit({
      type,
      id: type,
      title: type,
      body: "original",
      updated: 0,
      attachments: [],
    });
    await ws["pending"];
    const row = p.entries.find((r) => r.id === type)!;
    const first = String(sequence);
    ws["rejectEntry"](first);
    expect(row.localOnly).toBe(true);
    ws.edit({ ...row, body: "retry" });
    await ws["pending"];
    ws["rejectEntry"](first);
    expect(row.awaitingEcho).toBe(true);
    expect(row.pendingEvent).toBe(String(sequence));
    ws["rejectEntry"](String(sequence));
    expect(row.localOnly).toBe(true);
    expect(row.awaitingEcho).toBe(false);
    expect(row.pendingEvent).toBeUndefined();
    expect(row.body).toBe("retry");
  }
});
