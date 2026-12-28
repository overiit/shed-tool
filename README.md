# Shed

Shed is a source-available desktop workbench for one Git project at a time. A workspace is a Git worktree with its own branch, chat tabs and terminal. A task can start as a title. Starting work from it links the task to a workspace and conversation.

## Run locally

The tested target is Windows with WebView2, Git for Windows, Bun, Node.js for the desktop tests, stable Rust MSVC and the Visual Studio C++ build tools. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). The [sync server](sync/README.md) also targets Linux and macOS.

```powershell
bun install --frozen-lockfile
bun start
```

Build the standalone desktop executable with `bun run desktop:build`. It is written to `src-tauri/target/release/shed.exe`. No local web server is required. The optional collaboration service builds separately with `bun run sync:compile` into `out/`.

1. Choose noncommercial use or enter a commercial key. This early build accepts any nonempty key. See [terms](LICENSE.md).
2. Open a trusted checkout, initialize a new project or clone a remote. You can work without a remote. Configure your Git author before committing.
3. Use **New workspace** for a separate checkout beside the main one. Use **New chat** for a fresh conversation in the same checkout. You can also work directly on the primary branch.
4. Sign in with `codex login` or `claude auth login` in your own shell. Check **Settings / AI accounts**. Choose the provider in the composer. For a running job, explicitly stop and continue with the other provider. Shed carries the visible conversation, supplied files, project docs and recorded tool activity into the next CLI process. Long transcripts are supplied in temporary files. Providers decide how much they read.
5. Inspect changes before committing. Push before sharing a revision. A teammate can open the shared conversation and fetch the revision without the original contributor online, provided the Git remote and sync server are reachable.

### Optional tools

- Install Git LFS for large assets. GitHub pull requests use the authenticated GitHub CLI (`gh`). Git operations use the existing Git executable and credentials.
- Put `godot` or `code` on PATH for direct launches. The app searches for project.godot including nested game directories. For other engines use **Project actions** to save commands or ask the selected agent for suggestions. Inspect commands before running them.
- Agent capabilities vary by CLI version, account and model. Image generation and delegation use provider features. Read-only mode, CLI sandbox settings and session status are surfaced in the app. A provider may deny commands or lack the requested tool.
- Dictation, capture, media codecs and 3D rendering depend on the webview, hardware and OS permissions. Imported models can need separate textures. Use the original application for formats without an embedded viewer.

## Workspace guide

- **Ctrl+P** or **Ctrl+K** searches workspaces, recent commits, chat, docs, tasks and indexed files. Star a query to save it. **Alt+Left** and **Alt+Right** move through navigation history. **Ctrl+backtick** toggles the terminal.
- **Assets** opens a resizable panel. Expand it without losing filters or selection. Explore [dependencies and license records](docs/asset-licensing.md). Use @ to reference project files and folders.
- Reply on a message for team discussion. Only the main composer starts a provider turn. Select replies and attach the thread to deliberately provide that context. Synced project docs are included in agent prompts.
- **Checkpoints** capture changes before writable agent runs. They are local Git records, not backups of ignored files, external tools or remote effects. Check the preview and keep independent backups. After an interruption inspect the current files before continuing.
- **Settings / Design system** displays tokens, control states and interactive components. See [component and extension notes](docs/components.md).
- [Host a team server](sync/README.md) for shared events, media and presence. Git remains the transport for source files. A separate mobile client is not included.

## Trust and storage

Open only projects you trust. Git hooks, project commands, terminals and local CLI tools can run programs as you. Your provider may transmit workspace content to its own service. Review attachments, generated commands and shared project knowledge. Do not put credentials in team chats.

Local workspace data, including drafts, cached media and sync credentials, is stored in this app's webview profile. Clearing the profile removes that data. Use a private device account. Server members can read shared data. Keep API keys separate from Git and use HTTPS outside loopback. A sync server has no authority to start a desktop agent.

## Verification

Run the build before a native check on a clean checkout to generate icons and frontend files.

```powershell
bun run build
bun run check
cargo test --manifest-path src-tauri/Cargo.toml
bun test tests/workspace.test.ts sync/server.test.ts
bun run desktop:build
bun run sync:compile
$env:SHED_EXE = (Resolve-Path src-tauri/target/release/shed.exe).Path
node tests/desktop.mjs
node tests/handoff.mjs
node tests/handoff.mjs --reload
node tests/uploads.mjs
node tests/imports.mjs
node tests/folder.mjs
node tests/assets.mjs
node tests/profile-lock.mjs
node tests/server-smoke.mjs
node tests/release.mjs
node tests/team.mjs
node sync/browser.mjs --compiled
bun run verify
```

For media fixtures, install FFmpeg and run `node tests/media.mjs`. With Godot 4 on PATH, `node tests/playtest.mjs` opens a temporary scene that exits after recording a successful launch. To opt in to a real read-only provider test, run `node tests/review.mjs --live`. This uses authenticated Claude and Codex accounts and can consume provider usage.

For optional live integration checks, run `node tests/live.mjs --live image` or replace `image` with `codex`, `claude`, `switch`, `codex-test` or `build`. These use your signed-in accounts and may cost money. They check image decoding, real delegation, interrupted handoff, a sandboxed Node test and a Claude Git command followed by a file write. Other shell commands can require approval and be denied by the provider. No permission bypass is enabled. On Windows, a Codex provisioning error means the local shell could not start. Check the Codex runtime before retrying. You can also review and run a command directly in the workspace terminal.

Device uploads are staged locally for reuse across turns. Limits are 128 MiB per file, 256 MiB and 128 files per request. For larger assets use workspace references. Closing normally removes cached files. An abrupt shutdown may leave temporary files behind.

The other desktop tests create disposable repositories, WebView2 profiles and fixture executables. They exercise real process and Git boundaries without using provider accounts. Browser sync tests require Playwright Chromium or CHROMIUM pointed at a compatible executable. Local tests do not validate production storage, GitHub permissions or a signed installer. The verifier checks the staged index for printable ASCII, basic whitespace, unexpected artifacts and selected private data patterns. Review the diff as well. To enable the hook on a new clone use `git config --local core.hooksPath .githooks` after inspecting it.

## GitHub releases

Push to `main` in a GitHub repository with Actions enabled to run [Release Shed](.github/workflows/release.yml). Each push builds its tip commit. You can also run the workflow manually on main. The publish job needs permission to write repository contents. It uses the repository's built-in token. No personal token, storage credentials or model accounts are needed.

All five platform jobs must pass before publishing. The workflow uploads an unsigned Windows desktop executable, five standalone server downloads and SHA256SUMS. Tags include the run number and the first 12 characters of the commit. If uploading fails, rerun the failed job to complete the draft. Repeating an already published run leaves it alone. A build that finishes after main advances will not claim Latest.

`node tests/release.mjs` exercises the publishing script with fake files and a local CLI stub. It makes no GitHub requests.
