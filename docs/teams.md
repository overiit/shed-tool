# Working with a team

[Join or share a project](../README.md#team-setup) / [Send changes](#send-a-revision-to-the-team) / [Host a server](docker.md)

## Connect a project

Press **Ctrl Shift O** or click the project name to switch. Type a project name, server, or "local" and use the arrow keys and Enter. Projects under **Same folder** use the same Git files with separate chats and tasks. **Offline** means a team project has lost its connection or was disconnected. **This computer** is a separate local project. Opening it does not stop work or sync in the team project.

For a server behind your own domain, follow the [Compose and reverse proxy walkthrough](docker.md). The server stores conversations, documents and media. It can run without a game checkout or an agent account. Contributors still fetch branches through Git.

1. Select **Server projects** on the welcome screen or in the sidebar. Enter a server URL, API key and nickname once on this device. You can save multiple servers.
2. As the server owner, open a repository. Choose **Share** beside Project. Pick a server if you have several. From **Server projects**, choose **Share with server**. Check the detected remote. Select **Review local tasks and docs after linking** or later open **Team work > Copy local work** in the team project. Select only the items and attachments everyone should see. Copies are independent, and team docs may be included in agent prompts. Linked tasks, chats, commands and unavailable or flagged items stay local. Screening cannot detect every secret.
3. Choose **Invite to server** or use the invite icon beside a project in **Server projects**. Members can view and update every project on that server. The link chooses which project opens first. Send the link privately, then press **Done**. Your teammate can paste it on Shed's start screen and choose a nickname. Shed matches recent local checkouts by remote, including HTTPS and SSH variants. Choose **Link and open** or clone the repository. For a project without a remote, link your own copy or download a snapshot published by the owner.
4. Open **Team work** to read shared conversations and see who has which workspace. New clients publish visible branch names and titles. Upgrading both clients enables discovery even before the first message. Push code through Git before teammates get a branch. Uncommitted files stay on the original device.

## Day-to-day work

If edits overlap, open **Sync status > Review copies**. Check the original and the saved copy side by side. Choose which fields should replace the original or keep both entries. Replacing a field updates the entire field for everyone. **Text before updates** keeps the ten most recent replacements on this device. When the original revision is unknown, open the entries to compare and edit manually.

In **Team work**, pick a branch and select **Test pushed version**. Shed checks the branch with the same name on the configured Git remote and shows the commit and the launch command. Check the version warning if a teammate reports a different commit. Testing uses a temporary copy. It leaves local edits out and may need a build step or a Git LFS download. A temporary folder does not restrict access to your computer. Only run code you trust.

After launching a pushed version, open a feedback request that was active on that branch when you started the test. Choose **Pass** or **Needs work** for something you checked personally. Confirm to post a teammate reply with the full commit ID from the downloaded copy. Starting a command does not prove that the app ran correctly. Shed never reports a result automatically or adds terminal logs, files or unsent drafts. Reply normally if you did not test it. Results leave the request open. After reconnecting or restarting, launch the pushed version again to report another result.

All server members can discover projects. Use separate servers for separate trust groups. Forgetting a server removes its saved directory connection. Use **Settings > Team sync** to disconnect an individual project or manage invitations.

- **Share project > Share a playtest** uploads a ZIP of an exported game or app. Send the expiring link to testers. They need neither Shed nor a server key. Revoke the link from the same panel.
- **Team sync > Server diagnostics** checks reachability, version compatibility, authentication, active storage, runner availability and the local queue. Copy a redacted report for troubleshooting.
- **Settings > Usage history** starts with this project's local Shed conversations. Choose a recent project or all projects, then filter by workspace, provider, model, date range and source. Choose a chart bar to inspect contributing conversations and reports. Open a chat in the current project when its workspace is available. Private chats only appear when you select **Private chats**. The inspector reads local history without contacting a server or provider. Runner jobs and shared history are separate from local usage. Older synced reports with unknown origin count as shared. Copied and synchronized reports count once across projects. Local records take precedence over runner and shared copies. A shared copy cannot fill in or replace local billing data.
- Expand a model to set local USD rates per million tokens. CLI-reported costs take precedence. Estimates use the current rates for historical reports. Shed uses separate rates for ordinary input, cache reads, cache writes and output. Leave the cache write rate blank if you do not have a single applicable rate. Missing prices and incomplete token counts stay unpriced unless the CLI reported a cost, including zero. The inspector identifies separate specialist reports and reports from interrupted or failed runs. No extra usage is inferred for subagents or runs without reports. These totals describe the conversations saved in Shed and may differ from your provider invoice.

## Connections and recovery

If the project picker says **Sign in again**, open that server and use a new invitation or API key. A temporary outage does not require a new key. Check server availability before changing credentials. If creation succeeded but linking failed, use **Retry link** or find the existing project under **Server projects**. Do not share it a second time.

The bottom-right corner shows your Shed version. Open it for **Team sync**. Each connection checks the server's supported protocol range independently. An incompatible server pauses transfers for that connection. Update the indicated side and reconnect to resume pending work. Upgrade older servers that predate version negotiation before connecting new clients. Back up the data directory before upgrades.

Local work needs no services. To host a project privately, choose **Settings > Host sync > Start private server**, then **Open server projects**. The private server stops when Shed exits. For a permanent service use the CLI or Docker and configure an HTTPS proxy for remote connections. Open the server address to see setup instructions. New standalone servers save a private `owner.key` file unless you supply a key. The private local object store works immediately. A server owner can configure a hosted bucket and migrate existing media in either direction. See [storage and setup](../sync/README.md).

Use **Settings > Runners** to pair another checkout or start a runner here. See [pairing and access](../sync/RUNNERS.md). Run `shed runner` with the same options as `shed-runner`. In a local chat, ask for a build on an available device. Review a proposed action before sending the workspace. This uses the device once without moving the conversation. To delegate future messages, change the execution device. Playtest locally after reviewing the returned patch.

For automatic startup, first pair interactively. Use absolute paths and run under the same unprivileged user. Repeat the command without the pairing code. Keep secrets out of command arguments.

- Windows Task Scheduler can run the service at sign-in or startup. Set the program, arguments and working directory separately and enable restart on failure.
- Linux systemd user services can set `ExecStart`, `WorkingDirectory`, `Restart=on-failure` and `WantedBy=default.target`. Enable each with `systemctl --user enable --now NAME.service`. A user service needs a login or lingering.
- macOS LaunchAgents in `~/Library/LaunchAgents` use a separate `Label` and `ProgramArguments` array per service, with `RunAtLoad` and `KeepAlive`. Set PATH explicitly for tools installed by a package manager.

## Send a revision to the team

Open **Send to team** from the Git menu or **Team work / Revisions** in a connected team project. Save editor drafts first. Select whole files, enter a commit message and review the local commit. The selected files include edits made after staging. Unchecked edits stay local. **Use last commit** skips the local save.

**Check Git** compares the current branch with the same branch on the remote. It may download Git objects and refresh tracking information. A clean workspace can pull a newer team version after review. If both sides have new commits, review and merge them separately. Before pushing, check the destination, commit history and touched files. A new branch includes earlier history. Anyone with repository access can read the pushed commits. Git hooks, including Git LFS uploads, still run.

**Save and check Git** checks for newer team commits, saves your selection locally and shows the outgoing history. **Send update** asks for confirmation, pushes the reviewed commit and queues your optional test note with the commit ID. It leaves out chat. If verification fails after the push, return to the review and finish sharing the existing revision.

For separate control, choose **Commit locally** and **Push to Git**. After Git confirms the pushed version, **Share revision** queues a revision note through team sync. Including a synced team chat is optional. Private chats cannot be sent. A teammate can select **Test this revision** in **Team work / Revisions**. If the branch has moved, Shed blocks that launch. To deliberately try a later commit, choose **Test pushed version** from the workspace instead. A source revision does not include installed dependencies, ignored files or a packaged build. Everyone needs access to the same Git repository, submodules and any Git LFS storage.

In **Team work / Workspaces**, choose **Continue from revision** to open the saved commit even if your teammate is offline. **Get workspace** checks out the same branch in a new folder. **Update and open** moves a clean local copy forward. To keep local edits, unsaved drafts or a different commit, choose **Open separate copy**. This creates a separate local branch at the shared commit, with an optional snapshot of the synced conversation. Without Git access, you can only use revisions and assets you already downloaded. **Check latest push** checks the current branch tip, which may have changed since the handoff.
