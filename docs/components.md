# Components and extension points

## Inspect the interface

Choose Design system on the project chooser, or Settings / Design system inside a project. The samples share CSS variables, buttons, dialogs, keyboard-resizable dividers, the block editor, the attachment menu and the agent composer with the app. Sending a sample toggles its running state without contacting a provider.

Use graphite surfaces for the workspace, amber for the primary action and selection, and blue for discussion. Keep status text visible without relying on color. Test default, hover, keyboard focus, active, disabled, working, interrupted and error states. For workflow-specific screens, the desktop test scripts capture real application states under the ignored .context/screens directory.

## Boundaries

- src/main.tsx coordinates workspace selection, navigation and project actions. src/state.ts stores the device-local project. src/session.ts owns provider jobs and synchronization.
- src/ui.tsx contains shared controls. src/controls.tsx contains the model picker, popovers and dictation. src/confirm.tsx requires an explicit answer before a protected action proceeds.
- src/blocks.tsx supplies the Markdown editor for task descriptions and docs. src/response.tsx renders messages as React nodes. It does not interpret arbitrary HTML or fetch remote images.
- src-tauri/src/main.rs dispatches requests away from the UI thread. repo, assets, terminal and agents own native resources. Native operations must validate paths, revisions and arguments regardless of the frontend.
- sync/ is a separate host and client. Keep shared payloads versioned and separate from credentials, checkpoint IDs, local drafts and private tool output.

## Add a media type

Extend src/extensions.ts with a stable ID and a system that assigns a category to matching assets. The asset index builds a component record per file and applies enabled systems. Add a renderer in src/media.tsx and, when needed, comparison behavior in src/Compare.tsx. Keep fallbacks for unsupported formats. Add tests for an invalid file, missing dependencies and changing workspaces. Type groups and hidden paths can be edited in settings.

Extensions are compiled into the application. Neither repositories nor the sync server supply executable plugins. A new renderer for a native format such as Blender still needs a decoder or external integration.

## Interactive agent suggestions

Use Project actions to ask for project-specific commands or controls. A suggestion must occupy one line. The agent can choose values, labels and commands based on current work.

```text
SHED_ACTION: Test the scene | godot --path game
SHED_CONTROLS: [{"label":"Exposure","min":0,"max":2,"value":1},{"label":"Time","options":["Day","Night"],"value":"Day"}]
```

A command opens for review. Control choices append text to the draft. Neither format automatically executes code or starts another turn. Controls are limited to eight fields and twenty choices per field.
