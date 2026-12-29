import React from "react";
import { createRoot } from "react-dom/client";
import { Modal } from "../src/ui";
import { PrimaryTest } from "../src/PrimaryTest";
import { useCurrentVersion } from "../src/PlayCurrent";

window.calls = [];
const tip = {
  sha: "319fbaf634abcd",
  title: "Adjust lantern lighting in the dining room",
  date: "1771102440",
  projects: ["game"],
  missing: 0,
  size: 4387600,
};
window.__TAURI_INTERNALS__ = {
  invoke: async (_, { op, args }) => {
    window.calls.push({ op, args });
    if (op === "primaryInfo" || op === "sharedPreview")
      return {
        local: { ...tip, missing: window.missing || 0 },
        tracking: "refs/remotes/origin/main",
        address: "example.org/studio/kitchen",
      };
    if (op === "checkEngine")
      return { version: "4.8.stable", import: true, templates: false };
    throw Error("Unexpected request");
  },
};
const app = createRoot(document.getElementById("root"));
function Current() {
  return useCurrentVersion({
    root: "/work",
    project: "kitchen",
    items: [],
    tabs: [],
    godot: "game",
    ready: true,
    branch: "lighting",
    launch: (mode, path) => (window.launch = { mode, path }),
  }).inline;
}
window.display = (page) => {
  window.launch = null;
  app.render(
    page === "current" ? (
      <Current />
    ) : (
      <Modal
        key={page}
        title={
          page === "shared" ? "Test shared version" : "Test primary version"
        }
        close={() => {}}
      >
        <PrimaryTest
          root="/work"
          branch="main"
          shared={page === "shared" || page === "mismatch" ? [] : undefined}
          expected={page === "mismatch" ? "abc456" : undefined}
          engine="/tools/godot"
          start={(preview, cmd, program) =>
            (window.launch = { preview, cmd, program })
          }
          close={() => {}}
          refresh={() => {}}
        />
      </Modal>
    ),
  );
};
window.display("primary");
