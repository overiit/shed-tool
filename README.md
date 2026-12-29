<p align="center"><img src="src/shed.svg" alt="" width="68"></p>
<h1 align="center">Shed</h1>
<p align="center">A local Git workspace for working on your own, with a teammate, or with an agent.</p>
<p align="center"><a href="https://github.com/overiit/shed-tool/releases/latest">Download</a> &nbsp; / &nbsp; <a href="docs/install.md">Installation guide</a> &nbsp; / &nbsp; <a href="docs/docker.md">Docker Compose</a> &nbsp; / &nbsp; <a href="#shortcuts">Shortcuts</a> &nbsp; / &nbsp; <a href="sync/README.md">Host a team</a> &nbsp; / &nbsp; <a href="sync/RUNNERS.md">Run on another device</a></p>

![Reviewing a change to an order ticket in a Godot project](docs/images/changes.png)

Open a repository, make an isolated copy of a branch, and see exactly what changed. Shed keeps the conversation, terminal sessions, files and Git status together for each workspace. You can edit and commit without an AI account, GitHub or a sync server.

**Windows, macOS and Linux** / [Source available](LICENSE.md) / [Build locally](#build-locally)

## One bug, three views

In this demo an expired order kept firing a signal on every frame. We asked Codex to fix it in a small Godot checkout. The diff above shows the three lines it added. Here's the same change in chat and in the editor.

| Ask and review | Edit directly |
| --- | --- |
| [![Completed Codex turn with progress and final answer](docs/images/chat.png)](docs/images/chat.png) | [![GDScript in the worktree editor](docs/images/files.png)](docs/images/files.png) |
| Inspect tool calls, send another instruction or restore a checkpoint. | Find references, change a file and save it to this checkout. |

- **Workspaces.** Try a change on a separate Git worktree. Switch back to the main checkout without moving your edits.
- **Chat.** Add files, folders and feedback. Queue a follow-up or steer the current task. Codex and Claude Code use their own signed-in CLIs.
- **Files.** Edit UTF-8 files up to 2 MiB. Search the worktree, preview highlighted GDScript or HTML source and follow supported file references with Ctrl+click. HTML source opens without executing the page.
- **Assets.** Compare images, preview audio and video, inspect models, and organize files with tags and attributes.
- **Teams.** Share selected work through a self-hosted sync server. Pair optional runners for work on other machines.

**Hosting on Coolify?** Follow the [Coolify setup](docs/docker.md#coolify) for a generated or configured owner key, persistent storage and HTTPS on your domain.

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+Tab | Hold Ctrl and tap Tab to cycle through recent workspaces. Shift reverses direction, Escape cancels. |
| Ctrl+1 through Ctrl+9 | Jump to a visible workspace by sidebar position. Command also works on macOS. |
| Ctrl+Shift+K | Filter multiple workspaces by name, branch or open chat title. Try `branch:lighting` or `chat:shadows`. Use Up/Down to move, Home/End on a result, Enter to open, Escape to clear and Shift+F10 for a workspace menu. |
| F1 | Find commands, settings and workspace actions |
| Ctrl+P or Ctrl+K | Search the project, chats, tasks and commits |
| Ctrl+F | Find in the current file or page |
| Ctrl+Shift+F | Search file contents across the worktree, up to 500 matching lines |
| Ctrl+S | Save the current file |
| Enter during a run | Queue a follow-up with the current attachments |
| Shift + right-click | Use the system menu instead of Shed's context menu |

Use Command in place of Ctrl on macOS for search and save. Right-click a workspace, an asset or a message for actions in context.

Right-click a secondary workspace to **Pin** it below the primary checkout, **Hide** it under Hidden workspaces, or **Archive** it for later. Middle-click also hides it. Click a hidden workspace to reopen it, or use **Archived workspaces > Restore**. These choices only affect your local sidebar. Files, branches, uncommitted changes and chats stay intact.

### Pausing work and managing storage

Right-click a secondary workspace and choose **Suspend workspace** to save editor drafts, create a checkpoint and move the checkout to a sibling folder ending in `.shed-suspended`. The branch stays checked out. Staged edits, untracked files and ignored imports stay on disk. Stop agents, terminals and external tools first. Use **Suspended workspaces > Resume** to restore the original folder, tabs and conversation. Shed refuses to overwrite an occupied folder. Git may prevent moving a checkout with submodules.

Use the disk icon next to **Workspaces** or press F1 and choose **Workspace storage**. Folder sizes exclude Git history and links. Dependency and build totals use common directory names. Recycle individual ignored caches such as Godot imports and shaders after closing the engine. Files stay in system trash until you empty it. For larger cleanups, select idle workspaces and review the list before confirming.

To free disk space, right-click a secondary workspace and choose **Close workspace**. Review the folder path before confirming. Shed checks again before removing it. Commit or move local edits first, including untracked files. Move ignored files such as local settings or engine caches outside the checkout. Finish running agents and terminals and save editor drafts. Use **Closed workspaces > Reopen** to check out the local branch again with its chats. Reopening uses the current branch tip and may create a different folder. Keep the local branch until you are done with it.

### Working from a task

Select a task and choose **Start in new workspace**. The attached task holds its title and description. Type additional instructions or leave the composer empty. New workspaces and branches start from the latest local commit on the primary branch. Shed uses the local branch named by origin/HEAD, then main or master, then the primary checkout. The starting version shows the last known local commit. Shed does not fetch or pull automatically. **Review changes** opens the current workspace edits, which stay behind. Commit them and choose that branch to include them. Attaching a file gives the agent context without replacing files in the new workspace. **Advanced** lets you choose a different starting revision and control automatic naming. After creation, use the task link above the composer to return to the board. The task shows its creator and branch.

**Assets** opens a full page for the current workspace from the sidebar. Collapse it to keep browsing beside a chat. **Main workspace** identifies the original checkout. Its actual branch appears beside it.

Team work lists shared workspaces and conversations. For an optional note on an exact pushed commit, right-click a workspace and choose **Revision notes**. Review the conversation before sharing earlier messages and attachments.

Choose **Check version** to compare your checkout with the latest push. **Update and open** moves a clean branch forward without a merge commit. If you have local edits or different commits, choose **Open separate copy** to keep both versions. Starting from a shared chat copies its synced messages into the new workspace. If Git is offline, Shed labels the last downloaded version and leaves your branch in place. Team sync shares branch names, titles and commit IDs. Push changes through Git before teammates need them.

After the initial sync, **Team work** shows the latest change per shared task, document, conversation, revision or workspace from other devices. Opening a row marks it as seen. **Mark all as seen** clears the count on this device. The most recent 50 items are kept locally for this project. **Draft activity summary request** opens a fresh read-only chat with delegation disabled. Its draft uses teammate names, shared titles and statuses from the last day. Review the draft before sending it.

The activity list belongs to a server address and project ID. Open a different server through **Server projects** to start a separate profile. Queued uploads stay with the original address and key. Before changing the address of a server, let uploads finish and keep the original connection until you verify the new one.

## Install

Pick a package on [GitHub Releases](https://github.com/overiit/shed-tool/releases/latest). Git is required for local projects. You can start with one computer and add a sync server later.

| Goal | Download or guide | First step |
| --- | --- | --- |
| Windows desktop | `Shed-vVERSION-Setup-x64.exe` | Run Setup, then open Shed from Start |
| macOS | `shed-vVERSION-macos-ARCH.tar.gz` | Choose arm64 for Apple Silicon or x64 for Intel |
| Linux desktop | `shed-vVERSION-linux-ARCH.tar.gz` | Choose the full archive and install WebKitGTK |
| Linux sync host | [Docker Compose](docs/docker.md) | Build from this repository and point your proxy at 127.0.0.1:4320 |
| Sync without Docker | [Native service](sync/README.md) | Choose the package containing `-sync-` |
| Remote agent machine | [Runner pairing](sync/RUNNERS.md) | Install the full archive on the runner |

See the [installation guide](docs/install.md) for commands, checksums, unsigned build warnings and troubleshooting. Desktop builds check for updates. Click the version in the status bar to install a newer release.

### Your first project

1. Open a trusted Git folder, clone a remote or start a local project.
2. Use **Find actions** for supported software projects or select what an agent should inspect on the welcome screen. **Continue to workspace** prepares a draft with a Project setup prompt attached. Preview the instructions, choose an agent and review the base branch. Nothing runs until you start the workspace. Skip setup to work manually.
3. Review suggested actions. Save the commands you want in **Project actions**. Run a trusted command to see its logs in the docked terminal. **Stop** ends that run. **Hide** leaves it running.
4. Save repeat instructions under **Attach files > Prompt library**. Attaching a prompt copies its text into the draft. Editing the library later leaves earlier conversations intact.

| Set up a workspace | Choose what runs |
| --- | --- |
| [![Reusable prompt library](docs/images/prompts.png)](docs/images/prompts.png) | [![Suggested commands with individual review buttons](docs/images/actions.png)](docs/images/actions.png) |

### Try the current version

Use **Play current version** under the latest agent reply to launch files saved in this workspace, including uncommitted changes. This runs the current checkout even if the reply is older. For other apps, choose **Set up run** and review a development command first.

The branch beside Play identifies the workspace. Save editor drafts before testing. A primary or shared test runs in a separate folder and shows its branch and commit. Choose **Log** or **View error** to inspect a run without restarting it. When the latest reply is out of view, look in **Project actions**.

The change count comes from the last Git check. Chat results describe a past run. Shed can flag a different commit, branch or number of changed files here. Editing the same file again can leave the count unchanged. Rerun tests after editing.

After a local run, build, test or playtest ends, choose **Run report** by its results or in the terminal. Review the action name, last known Git state, time and outcome. Terminal output is optional. Check the filtered excerpt for sensitive data before attaching. **Attach to chat** adds a text file to your draft without sending it. Closing the terminal removes that run from the picker.

Choose **Create task** in a run report to record steps, expected behavior and observations. Only a title is required. You can include the last known revision and the selected run's result. Review the task before adding it to **To do**. Connected projects queue the task for team sync. If disconnected, save locally and select the task in **Team sync > Share local changes** after reconnecting. Creating a task keeps the edited report open. This action never copies chat content, the edited report or terminal output, and never starts an agent. Private chats and their runs cannot create tasks from reports.

The arrow beside the button opens the folder, editor, terminal or Godot. Use **Build before playing** for games that need a native build or asset import. Godot starts only after the command succeeds. Choose **Build full game** or **Build app** to configure a separate release build.

When reviewing an action, choose a workspace shortcut and **Save shortcut** to approve one-click launches here. **Run once** runs without saving. Commands can sync with teammates but approvals stay local to this checkout. Only trust projects and commands you have reviewed. The same command can run different code as project files change.

When a running terminal prints a local web address such as `http://localhost:5173/`, click the address in the status bar to open it. Shed checks the port only after your click. It accepts plain HTTP or HTTPS addresses on localhost, 127.0.0.1 and [::1] with ports from 1024 to 65535. It skips credentials, paths, query strings and fragments. The address shows what a terminal printed. A different program may be using the same port.

Click **Tests failed** or **Build failed** in the status bar to reopen the output without stopping your app. After closing the terminal tab, a short excerpt stays in memory for that workspace. URLs and the workspace path are hidden, but other sensitive output can remain. A successful rerun, **Dismiss result** or quitting Shed clears it. These excerpts are never synced.

Open **Project checks** in the status bar to set up or rerun the test and build shortcuts for this workspace. The last result of each stays on this device after restart. A changed command, branch, commit or saved file makes the result out of date. Unsaved editor text and ignored files are outside this comparison. Changes larger than 128 MiB, nested repositories or changed links can prevent verification. You can still run the command.

### Command line

For headless use, install Git and the agent CLIs on the machine that runs them. Run `shed accounts` to check sign-in. From the project directory try these commands.

```sh
shed status
shed ask --read-only "Explain the latest change"
shed new "Kitchen lighting"
shed repo status
shed checkpoint "Before playtest"
shed sync --data /path/to/private-data --port 4320
```

Git commands pass through to Git. A new workspace lives beside the checkout. Change directories to work in it. The CLI writes structured agent progress and makes a checkpoint before write requests. See `shed --help` for model, effort and subagent options.

### Connect a local agent

Open **Settings / AI accounts** or **Check agent setup** when choosing an agent during project setup. Shed checks each local command line tool, active sign-in and supported options. No test message is sent automatically. If a tool is missing, use the [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://code.claude.com/docs/en/quickstart) guide, then choose **Check again**. Restart Shed if needed. Install only the tool you plan to use. Sign in through the provider and keep all codes private.

**Test connection** shows the exact message and profile before sending. This optional request can use your plan allowance or incur charges. It runs locally with read-only settings from an empty temporary folder. Shed does not attach project files or chat history, publish the reply or add it to a thread. A successful response verifies that the profile can receive a reply. Individual models and tools may need additional access. If you stop the test, the provider may already have received the message.

### CLI detection on Windows

If your provider is missing, open **Settings / AI accounts**. Install only the CLI you plan to use. Restart Shed and open a fresh terminal after installation.

```powershell
winget install -e --id OpenAI.Codex --scope user
codex login status
```

Shed also checks common provider installation folders. Choose **Sign in** in Accounts if the CLI is installed but has no session. Use a named profile for a separate account.

## Team setup

Press **Ctrl Shift O** or click the project name to switch. Type a project name, server, or "local" and use the arrow keys and Enter. Projects under **Same folder** use the same Git files with separate chats and tasks. **Offline** means a team project has lost its connection or was disconnected. **This computer** is a separate local project. Opening it does not stop work or sync in the team project.

For a server behind your own domain, follow the [Compose and reverse proxy walkthrough](docs/docker.md). The server stores conversations, documents and media. It can run without a game checkout or an agent account. Contributors still fetch branches through Git.

1. Select **Server projects** on the welcome screen or in the sidebar. Enter a server URL, API key and nickname once on this device. You can save multiple servers.
2. As the server owner, open a repository. In **Server projects**, choose **Share with server**. Check the detected remote. Select **Review local tasks and docs after linking** or later open **Team work > Copy local work** in the team project. Select only the items and attachments everyone should see. Copies are independent, and team docs may be included in agent prompts. Linked tasks, chats, commands and unavailable or flagged items stay local. Screening cannot detect every secret.
3. Choose **Invite to server** or use the invite icon beside a project in **Server projects**. Members can view and update every project on that server. The link chooses which project opens first. Send the link privately, then press **Done**. Your teammate can paste it on Shed's start screen and choose a nickname. Shed matches recent local checkouts by remote, including HTTPS and SSH variants. Choose **Link and open** or clone the repository. For a project without a remote, link your own copy or download a snapshot published by the owner.
4. Open **Team work** to read shared conversations and see who has which workspace. New clients publish visible branch names and titles. Upgrading both clients enables discovery even before the first message. Push code through Git before teammates get a branch. Uncommitted files stay on the original device.

If edits overlap, open **Sync status > Review copies**. Check the original and the saved copy side by side. Choose which fields should replace the original or keep both entries. Replacing a field updates the entire field for everyone. **Text before updates** keeps the ten most recent replacements on this device. When the original revision is unknown, open the entries to compare and edit manually.

In **Team work**, pick a branch and select **Test pushed version**. Shed checks the branch with the same name on the configured Git remote and shows the commit and the launch command. Check the version warning if a teammate reports a different commit. Testing uses a temporary copy. It leaves local edits out and may need a build step or a Git LFS download. A temporary folder does not restrict access to your computer. Only run code you trust.

After launching a pushed version, open a feedback request that was active on that branch when you started the test. Choose **Pass** or **Needs work** for something you checked personally. Confirm to post a teammate reply with the full commit ID from the downloaded copy. Starting a command does not prove that the app ran correctly. Shed never reports a result automatically or adds terminal logs, files or unsent drafts. Reply normally if you did not test it. Results leave the request open. After reconnecting or restarting, launch the pushed version again to report another result.

All server members can discover projects. Use separate servers for separate trust groups. Forgetting a server removes its saved directory connection. Use **Settings > Team sync** to disconnect an individual project or manage invitations.

- **Share project > Share a playtest** uploads a ZIP of an exported game or app. Send the expiring link to testers. They need neither Shed nor a server key. Revoke the link from the same panel.
- **Team sync > Server diagnostics** checks reachability, version compatibility, authentication, active storage, runner availability and the local queue. Copy a redacted report for troubleshooting.
- **Settings > Usage history** starts with this project's local Shed conversations. Choose a recent project or all projects, then filter by workspace, provider, model, date range and source. Choose a chart bar to inspect contributing conversations and reports. Open a chat in the current project when its workspace is available. Private chats only appear when you select **Private chats**. The inspector reads local history without contacting a server or provider. Runner jobs and shared history are separate from local usage. Older synced reports with unknown origin count as shared. Copied and synchronized reports count once across projects. Local records take precedence over runner and shared copies. A shared copy cannot fill in or replace local billing data.
- Expand a model to set local USD rates per million tokens. CLI-reported costs take precedence. Estimates use the current rates for historical reports. Shed uses separate rates for ordinary input, cache reads, cache writes and output. Leave the cache write rate blank if you do not have a single applicable rate. Missing prices and incomplete token counts stay unpriced unless the CLI reported a cost, including zero. The inspector identifies separate specialist reports and reports from interrupted or failed runs. No extra usage is inferred for subagents or runs without reports. These totals describe the conversations saved in Shed and may differ from your provider invoice.

The bottom-right corner shows your Shed version. Open it for **Team sync**. Each connection checks the server's supported protocol range independently. An incompatible server pauses transfers for that connection. Update the indicated side and reconnect to resume pending work. Upgrade older servers that predate version negotiation before connecting new clients. Back up the data directory before upgrades.

Local work needs no services. To host a project privately, choose **Settings > Host sync > Start private server**, then **Open server projects**. The private server stops when Shed exits. For a permanent service use the CLI or Docker and configure an HTTPS proxy for remote connections. Open the server address to see setup instructions. New standalone servers save a private `owner.key` file unless you supply a key. The private local object store works immediately. A server owner can configure a hosted bucket and migrate existing media in either direction. See [storage and setup](sync/README.md).

Use **Settings > Runners** to pair another checkout or start a runner here. See [pairing and access](sync/RUNNERS.md). Run `shed runner` with the same options as `shed-runner`. In a local chat, ask for a build on an available device. Review a proposed action before sending the workspace. This uses the device once without moving the conversation. To delegate future messages, change the execution device. Playtest locally after reviewing the returned patch.

For automatic startup, first pair interactively. Use absolute paths and run under the same unprivileged user. Repeat the command without the pairing code. Keep secrets out of command arguments.

- Windows Task Scheduler can run the service at sign-in or startup. Set the program, arguments and working directory separately and enable restart on failure.
- Linux systemd user services can set `ExecStart`, `WorkingDirectory`, `Restart=on-failure` and `WantedBy=default.target`. Enable each with `systemctl --user enable --now NAME.service`. A user service needs a login or lingering.
- macOS LaunchAgents in `~/Library/LaunchAgents` use a separate `Label` and `ProgramArguments` array per service, with `RunAtLoad` and `KeepAlive`. Set PATH explicitly for tools installed by a package manager.

### Send a revision to the team

Open **Send to team** from the Git menu or **Team work / Revisions** in a connected team project. Save editor drafts first. Select whole files, enter a commit message and review the local commit. The selected files include edits made after staging. Unchecked edits stay local. **Use last commit** skips the local save.

**Check Git** compares the current branch with the same branch on the remote. It may download Git objects and refresh tracking information. A clean workspace can pull a newer team version after review. If both sides have new commits, review and merge them separately. Before pushing, check the destination, commit history and touched files. A new branch includes earlier history. Anyone with repository access can read the pushed commits. Git hooks, including Git LFS uploads, still run.

After Git confirms the pushed version, **Share revision** queues a revision note through team sync. Including a synced team chat is optional. Private chats cannot be sent. A teammate can select **Test this revision** in **Team work / Revisions**. If the branch has moved, Shed blocks that launch. To deliberately try a later commit, choose **Test pushed version** from the workspace instead. A source revision does not include installed dependencies, ignored files or a packaged build. Everyone needs access to the same Git repository, submodules and any Git LFS storage.

In **Team work / Workspaces**, choose **Continue from revision** to open the saved commit even if your teammate is offline. **Get workspace** checks out the same branch in a new folder. **Update and open** moves a clean local copy forward. To keep local edits, unsaved drafts or a different commit, choose **Open separate copy**. This creates a separate local branch at the shared commit, with an optional snapshot of the synced conversation. Without Git access, you can only use revisions and assets you already downloaded. **Check latest push** checks the current branch tip, which may have changed since the handoff.

## First project

On the welcome screen, **On this computer** finds common commands from project files without starting an agent. For example, a Bun project can offer `bun run check` and `bun run verify` when those scripts exist. Tauri projects with a Rust manifest and a Tauri configuration under `src-tauri` also offer desktop checks and tests. Select commands and choose **Save selected**. They stay local in **Project actions**. You can repeat this from Settings or **Find project actions locally** when setting up a shortcut.

For a simple command such as `bun run check`, **Review action** shows the script and any pre- and post-scripts in the current workspace's `package.json`. Use **Refresh** after editing it. The preview cannot inspect every nested command or guarantee what dependencies will execute. A shortcut runs the current project code, even after branch changes. Only run commands from sources you trust.

Open one checkout. Project setup can start a read-only conversation about launch commands, repository health, documentation and assets. You can skip it or revisit it in Settings. Review suggested actions before saving or running them. Setup prioritizes Build, Run and Development run. On Windows, direct .ps1 actions use PowerShell 7 when available and otherwise Windows PowerShell. Install PowerShell 7 for scripts that require it. If all policy scopes are undefined, the child process uses RemoteSigned. Existing execution policies stay in effect. Check that ignored tools and engine binaries exist in the selected workspace. Use More actions to organize saved commands by group and tags.

Use Ctrl+P to preview results across the project. Try `in:files card.gd -path:legacy`, `tag:food` or `ext:glb`. Task search accepts `stage:"in progress"`, `branch:main` and `file:png`. Asset tags and attributes are local. Review AI suggestions before applying them. A published documentation page is a snapshot, not a synchronized tag database.

Use the branch in the status bar to see the graph. Missing workspaces are Git records for unavailable directories. Shed does not prune those records automatically. Middle-click a terminal tab to end its process. Closing a chat hides it and keeps its history. Change the confirmation preference in Settings.

## Accounts and specialists

Settings > AI accounts lists the provider CLIs. System CLI uses the existing device login. For separate sign-ins, add a named profile for each provider. New requests use the active profile across local projects. Profiles use separate CLI configuration directories under the same OS user. Use separate OS users for untrusted workloads.

Enable subagents in the composer to let the lead ask the other signed-in provider for help. For example, ask Codex to fix an issue and have Claude review the change. Shed can make up to three sequential specialist calls per turn. The lead supplies the assignment, selected context and attachment references. Specialists can read the same checkout. A read-only parent cannot authorize edits. A follow-up on the same specialist thread gets its previous exchanges for that turn.

Sign in separately on each runner. The [runner guide](sync/RUNNERS.md) explains how to map a team identity to a profile on that device. The client never sends provider credentials through team sync.

## Chat and playtesting

For a new Godot workspace, open **Project actions** to see the game folder, main scene and engine. Shed reads local files without launching Godot. **Check engine** asks before running the selected executable with `--version`. If a fresh checkout needs [asset imports](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/import_process.html), choose **Open in Godot** for a trusted project, wait for the import, then choose **Recheck**. Editor scripts can run and update files. Shed checks for a Godot 4 import folder, not whether every asset is current. Godot resolves scene IDs at runtime.

Choose **Test primary version** from the Playtest or Actions menu to run the primary branch's last local commit in a temporary folder. **Check for updates** asks before fetching the tracked branch and lets you test the downloaded commit without merging. To update the actual checkout, open the primary workspace and review **Pull**. Use **Back** to return.

Review the command or Godot executable before running. For Godot, choose a project if the commit has several and expand **Build before playing** to add a preparation command. Automatic import requires Godot 4.1 or later. Use foreground commands only. Shed removes the temporary folder after the process stops. A crash or locked files can leave a copy in the system temp folder.

Built-in Godot previews of primary and shared commits start with **Use temporary Godot saves** checked. Leave it on to try another version without loading or replacing progress in the usual [Godot user data folder](https://docs.godotengine.org/en/stable/tutorials/io/data_paths.html). Uncheck it only if the game can safely read and update your normal saves. Ordinary Play still uses your normal saves. To try the current workspace from scratch, choose **Play with temporary saves** in the chat's run menu or the menu next to **Playtest** in the header.

Shed redirects the launched process's local Godot data directory for one run via `APPDATA` on Windows, `XDG_DATA_HOME` on Linux or `HOME` on macOS. Use a direct engine executable. Wrappers such as Flatpak can replace these variables and expose your usual saves. This also affects preparation commands inside a preview. The current workspace's separate preparation shortcut still runs normally. The temporary folder is removed on exit. This is not a sandbox. Cloud sync, plugins, scripts and custom paths outside `user://` may still modify other files. Custom run commands use the normal environment. Only test trusted projects.

The preview checks for missing Git LFS assets before launch. **Check engine** asks before running the selected executable with `--version` and checks for files in the matching export templates folder. Templates are optional for play. A file check cannot guarantee a complete export toolchain or detect custom template paths. To test save separation on a development machine, run `node tests/godot-saves.mjs /path/to/godot` with a Godot 4.1+ console executable. After `bun run build`, run `node tests/preview-saves.mjs` to test the preview controls in a browser.

The copy excludes uncommitted changes, ignored files and Git metadata. It reads Git LFS assets from the default local store. If any are missing, use **Download assets** to fetch them for the selected commit without merging. Projects with submodules or symlinks need a regular workspace. Only run trusted code. Commands and games can access files outside the copy, use the network and change saved games.

**Back to workspace** hides the running preview. Use **Show primary test** in the same menu to return to its terminal and stop it. On Windows with Godot on PATH, run `node tests/primary-playtest.mjs` to check both launch modes with disposable repositories.

Use **Queue** to send a follow-up when the current request finishes. Each message keeps its own files and model settings. **Steer** interrupts the active CLI and starts a new request with the conversation and new context. Partial local edits remain in the checkout. For a stopped remote job, inspect the retained runner checkout before continuing.

The composer shows the active provider, elapsed time and latest activity. Expand the progress log to see intermediate messages and tool results. The final reply is separate.

Switch projects without stopping agents or terminals. Open **Agent activity** in the title bar (Ctrl Shift A) to review running agents, paused queues and results by project. Use the arrow keys and Enter to open a chat. **Back** returns to the previous project and workspace after an activity jump. **Clear finished** leaves failed and interrupted work in view. Results last until you quit Shed. Pending queues are saved with their projects and wait for you to resume them after a restart.

Use the plus button in Terminal for independent shells. Hide preserves colors and scrollback until you close the session or quit Shed. Open an activity row to see reported output, status and expandable data. Provider CLIs sometimes buffer output until a command finishes. Run a project action in the terminal for live output.

Agents can mix Markdown with graphs, measured charts, static HTML, drawings, model previews and forms. A form fills a draft. Workspace proposals can be combined. Press Tab in an empty composer to accept a suggested follow-up. Review it before sending.

## Build locally

Use `bun run package:build` for a complete package in `out/package`. The tested target is Windows with WebView2, Git for Windows, Bun, Node.js for the desktop tests, stable Rust MSVC and the Visual Studio C++ build tools. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). The [sync server](sync/README.md) also targets Linux and macOS.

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
- In **Changes**, select a file and choose **Compare**. Drag across an image to reveal the other version or use **Difference** to see color and transparency changes. Difference previews scale down above 1800 pixels. Audio and video share a timeline. Switch which version you hear while both play, or choose **Separate controls** for independent playback and timestamp notes. Previews use local Git LFS objects and support up to 64 MiB per revision.
- Use **Project actions > More > Select Godot** to choose a specific executable. Shed can also detect a project engine or use Godot from PATH. Put `code` on PATH for editor launches. The app searches for project.godot including nested game directories. For other engines use **Project actions** to save commands or ask the selected agent for suggestions. Inspect commands before running them.
- Agent capabilities vary by CLI version, account and model. Image generation and delegation use provider features. Read-only mode, CLI sandbox settings and session status are surfaced in the app. A provider may deny commands or lack the requested tool.
- Dictation, capture, media codecs and 3D rendering depend on the webview, hardware and OS permissions. Imported models can need separate textures. Use the original application for formats without an embedded viewer.
- Blender files show the saved thumbnail, scene and object counts, and detected relative paths. Select an object name to comment or compare two saved versions. Shed reads the file without launching Blender or running embedded scripts. Counts may be partial after 128 MiB of decoded data. Device attachments and comparison copies have a 24 MiB preview limit. Previews can be missing or out of date. Export a GLB to rotate the model.

## Workspace guide

- **Ctrl+P** or **Ctrl+K** searches workspaces, recent commits, chat, docs, tasks and indexed files. Star a query to save it. **Alt+Left** and **Alt+Right** move through navigation history. **Ctrl+backtick** toggles the terminal.
- **Files** shows folders and files together. Drag either to the composer. Ctrl+Shift+F searches saved content. Results return immediately when you switch views and refresh if files changed. Ctrl+click a Godot resource to follow it inside its project.
- **Tasks** and **Project docs** belong to the whole project. Choose a workspace in the sidebar to return to its chat. In Board view, drag a task or focus it and use Shift+Left or Shift+Right to move it between stages.
- **Review & combine** in the suggestion pool checks titles in this project on your device. Review a possible match before creating a task or adding the ideas to an existing one. Select the descriptions and files to include. Open a task to return to the source investigations. **Evidence only** keeps a suggestion in the pool and adds selected screenshot notes, document text snapshots or recent commit references. Shared tasks and their evidence are visible to the team. Only open tasks are suggested as destinations. Completed work can have separate follow-up tasks. Older clients may still show linked suggestions. Concurrently accepted ideas stay on the board with a related task warning. If a target is removed, linked suggestions can return to the pool.
- **Investigate** in Tasks opens a read-only chat. Ask a question and attach references. Completed proposals go to **Suggestion pool**. Use **Inspect suggestions** to read the full text beside the list, open attachments and move between ideas with Up, Down, Home or End. Filter by source thread or switch back to cards at any time. Refine ideas in chat, dismiss or restore them, or choose **Accept as task** to add one to To do. Acceptance never creates a workspace or starts an agent. Use **References** to add earlier screenshots, concepts from project investigations, document text or task titles. Investigation requests include this chat's text, tool history and the current draft attachments. Prior files and project docs are not automatically attached. The provider can read the working folder. Select **Use as reference** on a concept to add it to a read-only investigation draft. Investigations run read-only with subagents off and add at most twelve suggestions per turn. With local Codex, check **Concept images** to request one to six images this turn. Shed keeps only unambiguous previews within the requested positions. The provider may generate more and charge credits. Shed cannot quote the price or cap spending. Each new turn starts with images off. The previews stay in Shed and can sync with the team without being added to Git. Older clients skip investigations and proposals until a suggestion becomes a task.
- **Compare** in the suggestion pool shows two alternatives side by side. Ask an investigation to compare approaches to a screen or interaction and attach a screenshot. Switch between each preview and its references, then choose A or B. With one visible idea, choose **Workspace draft**. **Open workspace draft** copies the selected title and description plus the displayed image if checked. Review the editable prompt and starting branch before you start work. No task is accepted, no branch is created and no agent runs until you take a separate action. The original conversation and other attachments stay out of the draft. Normal workspace sharing and agent context apply when sending. Earlier local ideas stay in the local profile. Shared profiles hide suggestions without a matching project ID, including unassigned suggestions in older profiles.
- **Assets** opens a resizable panel. Expand it without losing filters or selection. Explore [dependencies and license records](docs/asset-licensing.md). Use @ to reference project files and folders.
- Reply on a message for team discussion. Only the main composer starts a provider turn. Select replies and attach the thread to deliberately provide that context. Synced project docs are included in agent prompts.
- Click an object in a self-contained GLB or glTF model in chat to discuss it. Use the object name to focus it again. The note identifies a scene path, instance and exact model version. If the file changes, reopen the original or make a fresh note. For OBJ, STL or Blender files, export a GLB with embedded resources first.
- Click a screenshot in chat or pause a video or sound and choose **Note at playhead**. Select a numbered pin or timestamp to revisit the moment, reply, mark done or reopen. The discussion follows chat privacy. **Attach to chat** adds the original media, position and selected discussion to your agent draft. Drafts are separate for each timestamp, rounded to hundredths of a second. Older teammates see a message reply with a filename and time. Update Shed to seek to it or reply to a specific note.
- In Assets, Files and Changes, expand a teammate's name to see which branch has edits and copy a question. These indicators use the last reported Git changes, including renames and untracked files. They cannot see unsaved edits. Presence expires after 30 seconds without a heartbeat and clears on disconnect. A missing indicator does not guarantee a file is free. There are no locks. Opting in shares up to 80 project-relative paths on the active workspace, never file contents through presence. Keep this off if filenames are sensitive.
- **Nickname and presence** controls cursor, draft and filename sharing separately. All three default off. Your name and branch remain visible while connected. With draft previews on, teammates can see up to 1,024 characters of the active team chat draft as you edit it. Previews pause for attachments and @ references and stop sending after six seconds of inactivity. If the connection drops, the last preview may remain visible until presence expires. Anyone who saw the text may keep it. Switching back to a chat does not share its draft until you edit it.
- In a linked project, **New private chat** opens a separate conversation. Team chats remain shared. Private messages, notes, attachments and activity stay out of team sync, including while a local agent runs. Private chats use your provider account on this computer and cannot run on another device or send a handoff. This does not isolate your checkout. Workspace names, Git changes, shared documents and files you explicitly share elsewhere can still reach teammates. Under **Team sync > Nickname and presence**, opt into sharing changed filenames for collision warnings. A private run suppresses filenames for the whole workspace until Shed observes a clean working tree.
- **Checkpoints** capture changes before writable agent runs. They are local Git records, not backups of ignored files, external tools or remote effects. Check the preview and keep independent backups. After an interruption inspect the current files before continuing.
- **Settings / Design system** displays tokens, control states and interactive components. See [component and extension notes](docs/components.md).
- [Host a team server](sync/README.md) for shared events, media and presence. Git remains the transport for source files. A separate mobile client is not included.

## Trust and storage

Open only projects you trust. Git hooks, project commands, terminals and local CLI tools can run programs as you. Your provider may transmit workspace content to its own service. Review attachments, generated commands and shared project knowledge. Do not put credentials in team chats.

Local workspace data, including drafts, cached media and sync credentials, is stored in this app's webview profile. Clearing the profile removes that data. Use a private device account. Server members can read shared data. Keep API keys separate from Git and use HTTPS outside loopback. A sync server has no authority to start a desktop agent.

## Design system

Open **Settings / Design system** to explore the component index, test states and compare layouts at different widths. The sample composer runs locally without sending prompts.

<details>
<summary>Preview the component catalog</summary>

![Settings with the component search, state previews and token palette](docs/images/design.png)

</details>

## Verification

Run the build before a native check on a clean checkout to generate icons and frontend files.

```powershell
bun run build
bun run check
cargo test --manifest-path src-tauri/Cargo.toml
bun test tests/workspace.test.ts sync/server.test.ts sync/runners.test.ts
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
node tests/asset-comparison.mjs
node tests/run-task.mjs
node tests/profile-lock.mjs
node tests/server-smoke.mjs
node tests/release.mjs
node tests/team.mjs
node sync/browser.mjs --compiled
bun run verify
```

`node tests/asset-comparison.mjs` requires the frontend build, Playwright Chromium and FFmpeg with libvpx. It generates short samples in memory.

For media fixtures, install FFmpeg and run `node tests/media.mjs` and `node tests/time-notes.mjs`. Set `SHED_BLENDER` to the Blender executable and run `node tests/blender.mjs` to create and compare temporary scenes from factory settings. With Godot 4 on PATH, `node tests/playtest.mjs` opens a temporary scene, stops it and checks for incompatible engines. Run `node tests/actions.mjs` and `node tests/prompts.mjs` to exercise the action and prompt workflows. To opt in to a real read-only provider test, run `node tests/review.mjs --live`. This uses authenticated Claude and Codex accounts and can consume provider usage.

For optional live integration checks, run `node tests/live.mjs --live image` or replace `image` with `access` (Windows file listing and Git status in both sandbox modes), `codex`, `claude`, `switch`, `codex-test` or `build`. These use your signed-in accounts and may cost money. They check image decoding, real delegation, interrupted handoff, a sandboxed Node test and a Claude Git command followed by a file write. Other shell commands can require approval and be denied by the provider. No permission bypass is enabled. On Windows, a Codex provisioning error means the local shell could not start. See [Windows sandbox troubleshooting](docs/install.md#codex-cannot-list-files-on-windows). You can also review and run a command directly in the workspace terminal.

Device uploads are staged locally for reuse across turns. Limits are 128 MiB per file, 256 MiB and 128 files per request. For larger assets use workspace references. Closing normally removes cached files. An abrupt shutdown may leave temporary files behind.

The other desktop tests create disposable repositories, WebView2 profiles and fixture executables. They exercise real process and Git boundaries without using provider accounts. Browser sync tests require Playwright Chromium or CHROMIUM pointed at a compatible executable. Local tests do not validate production storage, GitHub permissions or a signed installer. The verifier checks the staged index for printable ASCII, basic whitespace, unexpected artifacts and selected private data patterns. Review the diff as well. To enable the hook on a new clone use `git config --local core.hooksPath .githooks` after inspecting it.

## GitHub releases

Push to `main` in a GitHub repository with Actions enabled to run [Release Shed](.github/workflows/release.yml). Each push builds its tip commit. You can also run the workflow manually on main. The publish job needs permission to write repository contents. It uses the repository's built-in token. No personal token, storage credentials or model accounts are needed.

All five platform jobs must pass before publishing. The workflow uploads five full packages, a per-user Windows installer, five standalone server downloads and SHA256SUMS. Tags and filenames use the release version, independent of the GitHub run number. Each first-parent commit on main after the last change to [VERSION](VERSION) advances the patch by one. Multiple commits per push can skip numbers. To start a new minor or major series, change VERSION to e.g. `0.3.0` or `1.0.0` in the release commit. Leave it unchanged for normal patches. Reruns keep the same version. If uploading fails, rerun the failed job to complete the draft. Repeating an already published run leaves it alone. A build that finishes after main advances will not claim Latest.

`node tests/release.mjs` exercises the publishing script with fake files and a local CLI stub. It makes no GitHub requests.
