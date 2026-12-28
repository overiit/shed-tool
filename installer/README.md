# Windows installer

Run these commands from the repository root on x64 Windows with Bun and Rust.
Use the same numeric version and publisher for both steps.

```powershell
bun run package:build
bun installer/build.ts --version 0.2.0 --publisher "Yard (useyard.app)"
bun installer/test.ts --version 0.2.0 --publisher "Yard (useyard.app)"
```

The build checks the SHA-256 digest of the [NSIS 3.13 archive](https://github.com/tauri-apps/binary-releases/releases/tag/nsis-3.13) before extracting it. It caches the archive under `out/` and compiles the maintenance helper with the locked Rust dependencies in this directory.

`out/Shed-Setup-x64.exe` bundles all five programs. Release automation renames this file to `Shed-v<version>-Setup-x64.exe`. If signing externally, sign the packaged programs before building and the final setup executable before computing release checksums. Publisher metadata alone does not provide an Authenticode signature.

## Installation

The setup runs for the current Windows user, puts the tools under `%LOCALAPPDATA%\Shed\bin` and creates a Start menu shortcut. Use Installed apps in Windows Settings for removal. Uninstall keeps projects, account data and server files. It removes only the PATH entry managed by the installer.

| Command | Behavior |
| --- | --- |
| `Shed-Setup-x64.exe` | Interactive setup. PATH is selected by default for a fresh install. |
| `Shed-Setup-x64.exe /S` | Install or repair without prompts. Keep the existing PATH preference on upgrade. |
| `Shed-Setup-x64.exe /S /NOPATH` | Skip PATH registration or remove a previously managed entry. |
| `Shed-Setup-x64.exe /UPDATE` | Wait up to 30 seconds for the desktop and agent to exit, update and relaunch. Show an error if setup fails and try to reopen the registered desktop when safe. |
| `Shed-Setup-x64.exe /S /UPDATE` | Same update with all error dialogs suppressed. |
| `Uninstall.exe /S` | Remove the installed programs without prompts. |

Close any active services and tools before upgrading. Setup never stops a process. It returns 32 when a file is in use, 1618 for concurrent setup, 1638 for a downgrade, and 0 on success. A changed PATH takes effect in new terminals.

## Interrupted upgrades

Setup stages the full package on the destination drive. It saves the existing files under a temporary `.shed-install-*` directory before replacing each executable by rename. Ordinary failures roll back the file changes and the registry transaction. Error 1603 during rollback leaves the backups in place.

The five programs cannot be replaced atomically as a group. If power or Windows shuts down during setup, close all Shed processes and rerun the same or a newer installer before using any of the programs. This repairs the full set and its registration. An interrupted attempt can leave a `.shed-install-*` folder under `%LOCALAPPDATA%\Shed\bin`. Keep it until the repaired installation works.

## Smoke test

The test checks the release executable's Windows file details, then builds two small installers with a unique folder, shortcut and registry subtree. A test-only helper simulates a full disk after three replacements and checks that all six files, registration and PATH revert. It starts a disposable instance of the real sync server, verifies that setup leaves it running, and exercises desktop exit and restart with a fixture. The test also checks long expandable PATH values, upgrades, downgrade rejection, publisher registration and removal.
