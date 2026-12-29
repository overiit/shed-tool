import React from "react";
import { createRoot } from "react-dom/client";
import { Accounts } from "../src/Accounts";
import { Preferences, ProjectSetup } from "../src/Preferences";
import { Modal } from "../src/ui";

const profile = {
  codex: ["default", "studio"],
  claude: ["default"],
  active: { codex: "default", claude: "default" },
};
const ready = {
  installed: true,
  authChecked: true,
  version: "codex-cli 0.125.0",
  loggedIn: true,
  missingFlags: [],
  testMessage: "Reply only with Ready. Do not use tools.",
};
window.statuses = {
  codex: { installed: false },
  claude: { ...ready, version: "Claude Code 2.1", loggedIn: false },
};
window.calls = [];
window.ready = ready;
window.__TAURI_INTERNALS__ = {
  invoke: async (_, { service, op, args }) => {
    window.calls.push({ service, op, args });
    if (service === "assets" && op === "web") return;
    if (op === "accounts") {
      if (args.provider) profile.active[args.provider] = args.profile;
      return structuredClone(profile);
    }
    if (op === "providerStatus") {
      const state = window.statuses[args.provider];
      if (!state) throw Error("Unavailable");
      return { ...state, profile: profile.active[args.provider] };
    }
    if (op === "connectionTest") {
      if (window.hold)
        return new Promise((resolve) => (window.finish = resolve));
      if (window.failed) return window.failed;
      return { received: true };
    }
    if (op === "cancel") {
      if (!window.tried) {
        window.tried = true;
        return { cancelled: false };
      }
      window.finish({ cancelled: true });
      return { cancelled: true };
    }
    throw Error("Unexpected request");
  },
};
const app = createRoot(document.getElementById("root"));
window.display = (page) => {
  app.render(
    page === "project" ? (
      <Modal title="Welcome to your project" close={() => {}}>
        <ProjectSetup
          project="Demo kitchen"
          local={{ root: "/work", paths: ["game/project.godot"], entries: [] }}
        />
      </Modal>
    ) : (
      <Modal wide title="Settings" close={() => {}}>
        <Preferences page="AI accounts" select={() => {}}>
          <Accounts root="/work" />
        </Preferences>
      </Modal>
    ),
  );
};
window.display("accounts");
