import { createRoot } from "react-dom/client";
import { Modal } from "../src/ui";
import { Runner } from "../src/Runner";
import { newChat } from "../src/state";
import type { Workspace } from "../src/session";
import type { Device } from "../sync/runner-api";
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (
      _: string,
      { op, args }: { op: string; args: { review: boolean } },
    ) => {
      if (op !== "runnerSnapshot" || !args.review)
        throw Error("Unexpected native operation");
      return {
        head: "6a974ec912e0" + "a".repeat(28),
        tree: "b".repeat(40),
        changes: [
          { status: "A", path: "textures/lamp.png" },
          { status: "M", path: "scenes/restaurant/Kitchen.tscn" },
          { status: "D", path: "lights/old.tres" },
        ],
      };
    },
  },
});
const ws = {
  session: { owner: true },
  p: {
    entries: [
      {
        id: "build",
        type: "action",
        title: "Build Windows",
        body: "./scripts/export.ps1 windows",
      },
    ],
  },
  client: {
    keys: async () => [],
    config: { url: location.origin, key: "fixture" },
  },
  jobs: new Map(),
  targets: new Map([["/topic", { id: "mac", actions: [] }]]),
  send: async (
    _root: string,
    _chat: unknown,
    _continuing: boolean,
    action: string,
    device: Device & { review?: { count: number } },
  ) => {
    if (!device?.actions.includes(action)) throw Error("Stale device");
    if (device.review?.count !== 3) throw Error("Missing file review");
    document.body.dataset.sent = action;
  },
};
const root = createRoot(document.getElementById("root")!);
const render = (mode: string) =>
  root.render(
    <Modal title="Runners" close={() => {}}>
      <Runner
        key={mode === "missing" ? "missing" : "main"}
        initialCommand={mode === "missing" ? "Build iOS" : ""}
        ws={ws as unknown as Workspace}
        chat={{
          ...newChat("restaurant-lighting"),
          privateChat: mode === "private",
          investigation: mode === "research" ? { concepts: false } : undefined,
        }}
        root="/topic"
        projectRoot="/main"
        launch={(args) => (document.body.dataset.args = JSON.stringify(args))}
      />
    </Modal>,
  );
Object.assign(window, { changeChat: render });
render("team");
