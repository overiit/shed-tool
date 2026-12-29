# Install Shed

Use the [latest release](https://github.com/overiit/shed-tool/releases/latest) for a desktop or runner. To host a team on a Linux server, go straight to [Docker Compose and HTTPS](docker.md). You do not need a desktop, GPU, agent account or checkout of your game on the sync server.

## What goes where?

| Machine | Install | What it does |
| --- | --- | --- |
| Your development computer | Git and the full Shed package | Edit files, review changes and run local tools |
| Another contributor's computer | Git, Shed and their own checkout | Join shared discussions and fetch published branches |
| Optional sync server | One Compose service or the standalone sync binary | Keep shared chat, docs, tasks and media online |
| Optional build machine | Full package and the tools needed by the project | Run a paired agent or an approved action |

For a single computer, start with the first row. You can use the editor before you set up an agent. GitHub is optional. If a teammate needs your changes while you are offline, commit and push them to a Git remote. Sync keeps shared context available. Local uncommitted changes stay on your machine.

## Pick the right file

Open **Assets** on the release page. The version is in each filename. Use the same version for all five programs. Archives with `-sync-` contain only the server. GitHub's source archives require a local build.

| System | Full package | Install location |
| --- | --- | --- |
| Windows x64 | `Shed-vVERSION-Setup-x64.exe` | `%LOCALAPPDATA%\Shed\bin` |
| macOS, Apple Silicon | `shed-vVERSION-macos-arm64.tar.gz` | `~/.local/bin` |
| macOS, Intel | `shed-vVERSION-macos-x64.tar.gz` | `~/.local/bin` |
| Linux, Intel or AMD 64-bit | `shed-vVERSION-linux-x64.tar.gz` | `~/.local/bin` |
| Linux, ARM 64-bit | `shed-vVERSION-linux-arm64.tar.gz` | `~/.local/bin` |

On macOS or Linux, `uname -m` shows your architecture. Use arm64 for `aarch64` or `arm64` and x64 for `x86_64`. The examples below assume the selected archive is the only matching file in the current folder. If several versions are present, use the exact filename.

### Verify downloads

Download `SHA256SUMS` from the same release. Compare the entire hash next to your filename. Stop if it differs.

- Windows PowerShell - `Get-FileHash .\Shed-v*-Setup-x64.exe -Algorithm SHA256`
- macOS - `shasum -a 256 shed-v*-macos-*.tar.gz`
- Linux - `sha256sum shed-v*-linux-*.tar.gz`

These checksums come from the same GitHub release as the files. They detect corruption. They do not independently authenticate the publisher. Shed builds are unsigned. Follow your organization's software policy if the OS blocks a download.

## Windows

1. Install [Git for Windows](https://git-scm.com/download/win). Open a fresh PowerShell and run `git --version`.
2. Run the versioned Setup executable. Leave **Add Shed to my PATH** enabled for CLI use. Setup installs the desktop, CLI, sync server, runner and agent worker. If missing, the [Microsoft WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) requires a download.
3. Start Shed from the Start menu. In a new PowerShell, check `where.exe shed` and `shed --help`.

If you previously downloaded a single desktop executable, replace your shortcut with the Start menu entry. The old copy cannot find the companion programs. For a portable installation extract the full Windows ZIP into its own folder, keep all files together and run `.\shed.exe desktop`.

The publisher metadata is Yard (useyard.app). Windows may still report an unknown publisher. If setup is interrupted, close Shed processes and rerun the same or newer setup. See [installer recovery](../installer/README.md).

## macOS

Install Git with your usual package manager or Apple's command line tools. Verify `git --version` before continuing. In Terminal, change to the directory containing the full package and run the following.

```sh
mkdir -p shed-package
tar -xzf shed-v*-macos-*.tar.gz -C shed-package
./shed-package/shed install
"$HOME/.local/bin/shed" desktop
```

Shed is distributed as executables. Launch it from a new login shell with `shed desktop`. These builds are not notarized. See [Apple's guidance for downloaded software](https://support.apple.com/en-us/102445) if macOS refuses to launch a binary.

## Linux

The full binaries target glibc. A graphical session and WebKitGTK are needed for desktop mode. On Ubuntu 24.04, install the runtime dependencies first.

```sh
sudo apt update
sudo apt install git libwebkit2gtk-4.1-0 libayatana-appindicator3-1 libxdo3
mkdir -p shed-package
tar -xzf shed-v*-linux-*.tar.gz -C shed-package
./shed-package/shed install
"$HOME/.local/bin/shed" desktop
```

For a headless installation, skip the desktop launch. See [native sync hosting](../sync/README.md) or [runner setup](../sync/RUNNERS.md). Do not run `shed install` as root. On macOS and Linux, installation adds `~/.local/bin` to your login profile. Use `install --no-path` to manage PATH yourself.

## Open your first project

1. Choose personal or commercial use according to the [license](../LICENSE.md).
2. Open a trusted Git checkout. If you have no checkout, clone a remote or create a local project. Set your Git author before your first commit.
3. To work manually, select **Skip setup**. Open **Files** and use Ctrl+Shift+F to search. On macOS use Command instead of Ctrl.
4. To work with an agent, install [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://code.claude.com/docs/en/setup) on the machine that runs it. Check **Settings > AI accounts**. Use **Sign in** for your chosen account. Run `shed accounts` in a fresh terminal to check detection.
5. Open **Settings > Project setup**. Select the checks you want and choose **Continue to workspace**. Open the Project setup attachment to read its instructions. Edit your message, choose a model, check the base branch and click **Start in new workspace**.
6. Read each proposed command before you save or run it. Return to saved commands from the actions dropdown. Use **Hide** to keep an action running or **Stop** to end it. Use **Changes** to inspect edits before committing.

For game projects, install the engine and import assets first. If the project uses Git LFS, install it, then run `git lfs install` and `git lfs pull` in the checkout. Follow the project's own instructions for native libraries. For Godot, check the version in the project's build instructions and use **Project actions > More actions > Select Godot** to choose a matching binary. Only allow a detected project executable if you trust its source.

### Codex cannot list files on Windows

If even `Get-ChildItem -Name` or `git status --short` returns "approval request failed", check the computer running the agent. Shed uses noninteractive Codex. Typing approval in chat cannot accept a CLI permission prompt.

1. Update Shed and check the Codex CLI version in **Settings > AI accounts**. On a remote runner, update the runner and its CLI too.
2. Try a read-only chat in the same workspace. Ask Codex to run both commands above. If they fail, launch `codex` interactively using the same account and profile, complete Windows sandbox setup if prompted, then retry in Shed. For a managed PC, ask the administrator which sandbox is allowed.
3. If basic reads work, check the exact command and path that requested extra access. Review it yourself before running it in Terminal.

When the profile has no Windows sandbox configured, Shed requests Microsoft's native isolation (MXC) where supported and the elevated sandbox as a fallback. The fallback can require administrator approval for setup. Shed keeps explicit sandbox settings from the user's Codex config.toml and does not edit your Codex config or automatically approve commands. See [Codex Windows sandbox setup](https://developers.openai.com/codex/windows/).

## Add a team later

Start [one sync server](docker.md) for your team. Open **Server projects**, enter its HTTPS URL, your own key and a nickname, then choose **Connect server**. In an open repository choose **Share with server**. Only the owner can create a server project. Keep the owner key private.

Choose **Invite to server** or the invite icon beside a project in **Server projects**. Send the one-time link privately. Members can view and update every project on the server. The link chooses which project opens first. Use a reachable HTTPS address for teammates and reserve **Test on this computer** for local testing.

Teammates paste the link on Shed's start screen, enter a nickname and choose whether to download a copy or link an existing folder. Use **Team work** to see workspaces and chats. Git carries pushed changes.

## Upgrade and troubleshoot

- Click the version at the bottom right or open **Settings > Updates**. By default Shed checks GitHub at startup and every six hours. Manual checks also work. Save changes, finish active jobs, and close terminal sessions before installing. The app verifies the GitHub release digest, installs for the current user and restarts. A portable copy remains in its old location.
- Update a separately hosted server or runner on that host. Back up the data directory first. If a client reports incompatible protocols, follow its update prompt for that connection.
- If the CLI is missing, open a new login shell and check `command -v shed` or `where.exe shed`. If multiple paths appear, check that the first entry belongs to the intended installation.
- If hosting sync fails with a missing executable, confirm that `shed-sync` and `shed-desktop` are in the same folder. Reinstall the full package if needed.
- If the game opens but cannot progress, check the terminal for engine version, import and native extension errors. Confirm that the selected worktree has its own generated dependencies.
