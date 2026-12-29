# Running work on another computer

Start with two checkouts of the same project. Install Shed, Git and any tools
your commands need on the runner. Keep the bundled `shed-agent` helper beside
`shed-runner`. Shed uses the helper for local changes and returned patches.

- **Builds and tests** needs no Codex or Claude installation, account or API key. Only the commands saved on the runner can be requested. To check the connection, choose **Add Git check**. After pairing, review and run **Check** from Devices. It reports Git status without building the project.
- **Agent work** needs Codex or Claude Code installed and signed in on the runner. Check login mappings before sharing access. "Agent work allowed" describes permissions and does not verify the login.
- **Agents, builds and tests** allows both independently. A command does not start an AI session unless the command itself calls an agent.

1. Connect the desktop app to your sync server. In **Runners > Set up**, choose **This computer** or **Another device**. Choose what this device may run. For local setup, enter an optional name, add any commands, then choose **Pair this computer** and skip to step 3.
2. For a remote runner, choose **Set up another device** or **Set up > Another device**. Open a terminal at the root of your checkout on the other computer. Use the displayed command. Replace the sample server URL below with the HTTPS address of your project, including its project path. A loopback address works only on the same machine. Choose **Create pairing code**, then **Copy code**. Paste it into the hidden prompt. Keep the terminal open.

   ```sh
   shed-runner --server https://sync.example.org --repo . --allow actions --action "Check=git status --short" --pair-stdin
   ```

   If the shell cannot find shed-runner, replace just the first word with its full path. In Windows PowerShell, for example, use `& "C:\Tools\Shed\shed-runner.exe"`. In macOS or Linux shells, use a path such as `"$HOME/Shed/shed-runner"`. Adapt these paths to your installation.

3. When **Review device** appears, open it and match the full ID with the terminal before approving. You can also use **Devices > Approve device**. New servers tie the code to your chosen permission and one device ID. If the command asks for different permissions, copy the original command again or cancel the code and create a new one. On older servers, check pending requests and confirm their permissions manually. Choose the owner alone or also one trusted member key. Codes expire in ten minutes and work once. Use **Cancel code** to invalidate an unused code. Avoid putting the code in shell history. Keep server API keys off runner machines.
4. Choose **Use runner** for agent requests from this workspace. To run just
   one build or test, click its name on a ready device. Your chat stays on
   the original computer. Follow progress and stop work from chat.
   The command count includes ZIP builds. Use **Build a ZIP** to see downloads
   or **Commands without ZIP** to see commands that return only logs and changes.
5. Check the returned files in Changes and playtest locally. Select This computer
   to go back to local execution. Disconnecting resets device selections.

## Pick a build machine

Select **Find runner** beside a saved project action or **Build on a runner** from the play menu. Shed matches the command name exactly. It does not send the local command or verify that the runner uses the same script. Check the command with the person managing the runner.

Choose a platform and select **Build a ZIP** for downloadable results. Review the commit and saved file changes before choosing **Run once**. Renames appear as a deletion and an addition. A changed commit or file snapshot requires another review. The file list stays on this computer. The changes themselves go through the sync server when submitted.

Review waits briefly for the tool report from a newly paired device. Leave the review open to see the result or choose **Check again** after a delay. Checks are advisory and never run the command. The elapsed time in chat includes setup and transfer.

Expand the report to see what the device found. An approved build runner checks Git, Git LFS, its checkout marker, helper file, temporary folder access, and whether that folder has at least 2 GiB free. It looks up a recognized first command on PATH. Custom scripts, tool versions, project dependencies, available commits and total space needed still require review.

The runner sends flags and recognized tool names with its existing poll, without arguments, absolute paths or exact disk sizes. Reports are visible to the owner and the member assigned to that device. The server keeps them in memory and stops sending them within 20 seconds without a new report. While an open review refreshes an expired report, it marks the earlier result as stale. If the check fails, it replaces the old result with guidance. Old servers and runners continue to work without a check. Nothing starts until you confirm **Run once**.

Choose **Latest run** in Runners or open **Recent builds**. Review the most recent 30 results on this branch from this device and account. Expand **Runner log** or open the original chat for details. Cleared chats and older records without an account identifier do not appear in this list. **All downloads** shows available builds across workspaces. Search by device, ZIP name or short commit ID. You can also use **View build** in chat.

**Compare saved files** checks the commit and saved Git file tree against the version submitted for that job. This is a local check at the time shown. It includes saved, uncommitted changes and skips unsaved text and untracked ignored files. Changes returned by a runner can also cause a difference. A match does not verify dependencies or prove the build works. Use **Save ZIP as...** for the selected run and inspect the ZIP before running anything from it.

## If a build fails

Open the failed action in chat. Shed looks for common errors in the last part of the local runner log. Follow the suggested check or expand **Runner log** for details. The copy button copies just the guidance, without command output or device names. Opening **Runners**, **Changes** or **Files** never restarts the action.

- Check the project and source files in **Files**. Save editor changes before submitting. Send the latest commit to the shared repository if the other computer cannot find it.
- Each job gets a fresh project folder. Install the necessary tools on the runner. The approved command must prepare dependencies it needs, including those normally kept in ignored folders. For a Godot export, check the preset name and matching export templates.
- For a downloadable build, set the output to the folder or ZIP the command actually creates. Use a new, dedicated path excluded by the project's `.gitignore`. An empty output setting returns only changes and logs.
- If the connection drops, retrieve the original result before trying again. A ZIP can finish even if local edits prevent the returned patch from applying.

## Restarting a runner

On later starts, omit `--pair-stdin`. Commands are saved privately on the
runner. Omit `--action` to reuse them or pass a new list to replace them.
The runner accepts multiple named actions and executes only commands configured
on that computer. The GUI can pair or restart this computer with saved actions.
Set `SHED_GIT_TIMEOUT_SECONDS` to change the ten minute per-command Git timeout. If invoking the internal shed-agent protocol directly, keep stdin open until the result. Closing it cancels work. Use `--timeout SECONDS` to cap a job including setup (zero means unlimited). Use `--once` to exit after one job, `--worker PATH` to locate shed-agent and
`--state-dir DIR` to override the default private credential directory
`~/.shed/runners`. Keep that directory outside the checkout. Revoke a device
from Runners to cancel jobs and invalidate its credential. You can also set `SHED_RUNNER_STORE` to a private folder outside any checkout.

## Access and recovery

- At pairing time, `--allow actions` permits named commands only, `--allow agents` permits agent jobs only, and `--allow both` permits both. The default is both. The server owner can narrow this in **Manage access**. Changing the scope cancels active jobs. A runner enforces its original limit even if the server does not support scopes. These limits control job types. Agents and scripts still run with the machine user's permissions and may execute code. Only allow trusted users and trusted repositories.
- If the runner goes offline, check the device's network and terminal. Restart from the same checkout and project address without a pairing code. In chat, select **This computer** to continue locally.
- If the device is revoked, stop it, check with the server owner, and pair again with a fresh code. A new pairing replaces saved credentials, commands and account mappings for this checkout. Revoke the old registration before replacing it.

## Bring a build back from a runner

On the build computer, stop any existing runner. In **Runners > Set up**,
choose **Add command** or pick a project action. Review its exact command.
Enter the new output folder or ZIP, relative to the project root. Add this
path to `.gitignore` so build files stay out of source changes. Leave output
blank for tests that only need logs. Start the paired runner to save the
list on that computer. The desktop replaces only commands with matching
names. Removing a new row leaves saved actions alone. Choose **Clear saved
actions** explicitly to remove all commands on the next start.

The CLI equivalent for a project with an export script is

```sh
shed-runner --server https://sync.example.org --repo "/path/to/project" --action "Build=sh scripts/export.sh" --output "Build=build/linux"
```

Use the full server address including its project path. On Windows,
`--action "Build=./scripts/export.ps1 windows"` invokes PowerShell. Other
Windows commands use cmd.exe. Linux and macOS commands use /bin/sh.
Supplying `--action` replaces saved commands and output paths. Include
`--merge-actions` to replace only matching names. Omit both
flags to reuse them. Use `--clear-actions` to remove them all.

After a successful build, Shed packages the specified folder or uploads
the specified ZIP in verified 8 MiB parts. The runner needs space for a
temporary ZIP. Keep folders below 4 GiB and 65,535 files. Provide your own
ZIP up to 8 GiB for larger exports (also 8 GiB unpacked and 65,535 entries).
Use a new destination containing only files you intend to send. The runner
checks folder and ZIP names for hidden paths, common credential names, links
and duplicates. Use plain files with Store or Deflate compression. For app
bundles that rely on symlinks, build an installer or disk image and place
that in the output folder. Inspect the contents before sharing. Shed cannot
detect secrets embedded in files, nested archives or executable code.

Open **Runners > Devices** and filter by capability and host platform.
Choose **Build a ZIP** to see commands that return a download. The platform
is the computer running the command. A cross-compiled game may target a
different platform. Check the command and device before confirming. One-off
actions leave your agent selection unchanged.

The chat shows the last reported job phase, time since the runner's last
heartbeat and a cancel control. Older servers may only report a running
job. A connection error retries the status check without sending the job
again. If contact is lost, check the device before starting another job.
Closing the desktop or losing status updates leaves submitted jobs running.
Once the runner finishes, Shed waits for local changes to apply before
closing the job. A late stop cannot undo these changes.
Cancellation stops active server work, but an offline runner may still be
stopping. Failed builds leave returned edits as a patch for manual review.

For a completed export, choose **View build** in the original conversation
to save the private ZIP or create a separate playtest link. The download
belongs to the original project and account. A chat message does not grant
anyone access to the build.

Each export runs in a fresh worktree. Git and Git LFS reuse objects from
the runner's existing clone. If an LFS pointer remains in place of a large
file, check the runner's LFS credentials and exclusions, push missing objects
and retry. Use a full checkout, without sparse or skip-worktree entries.
For folder exports, Shed packs large files first with fixed timestamps.
Extract into a new folder because copy-if-newer tools may skip these files.
This keeps more of the ZIP identical after a small edit. The server checks
matching parts against the last unexpired successful build by this member
on this runner, in this project, for the same action. It reads and hashes
the stored parts, which may incur bucket reads. Missing or changed parts
are uploaded. A slow or unavailable storage check switches to normal uploads
for the rest of the job. Older servers receive the complete build. No build folder,
agent credentials or working files are shared between jobs.

A connected idle runner can wait up to two seconds on its existing outbound
request. Submitting a job wakes the runner so it can request work with fresh
authorization. Older runners and servers keep polling as before. For a build
without local edits, the runner checks Git status, checkout flags and the list
of LFS files in parallel. Each retry still starts with a fresh worktree.

Run `bun tests/runner-preparation.ts` with Git LFS installed to measure job
pickup, checkout, checks and total time through the runner's completion
message. The test pairs a local runner to a disposable server, runs a tiny
command on a project with 1,024 small files and one 16 MiB LFS file, then
retries failed builds and verifies a missing LFS file blocks the command.

To measure transfers with Git LFS installed, build the local shed-agent
binary or set SHED_WORKER to its path. Run
`bun tests/runner-performance.ts`. This creates a disposable 24 MiB export
and checks repeat, edited, offline and older-server behavior. Numbers count
ZIP payload bytes and exclude protocol traffic.

The person who started the build and the server owner can find it under
**Runners > Recent builds** for up to 24 hours. Removing access to the runner
also removes that person's access to its builds. **Save ZIP as...** uses your
account. Choose a new filename and keep Recent builds open during the transfer.
The desktop app verifies each part against the server manifest before saving.
An interrupted connection retries the affected 8 MiB part up to three times.
Closing this tab cancels the save. Pick a local disk that supports download
safety information (NTFS on Windows). Browsers without a file picker can
download up to 128 MiB. Prebuilt ZIPs require room for a private copy.
It never extracts or launches the ZIP. Only run builds from people you trust.
**Create link** gives access to anyone with the link for one day.
Revoke it early in **Share a playtest**. No public link exists until you
create one. Removing a private build leaves existing playtest links active.

If delivery fails, the runner returns the source changes separately. Check
the runner terminal for the retained checkout and prepared ZIP. You can
retry that ZIP using **Share a playtest** on the runner computer. After
recovering the files, remove the temporary checkout with Git and delete
its temporary ZIP. Retained workspaces are never deleted automatically.

## Matching versions

Use `shed-runner --version` and `shed-sync --version` to check a package
before pairing. The runner checks the server protocol before sending a
pairing code, at startup and after a connection loss. The Runners panel
shows each device's last reported release. A legacy device with no recorded
protocol needs to reconnect with a current runner before it can accept jobs.
If the server changes to an incompatible protocol, the runner stops. Review
its terminal and restart it after updating the incompatible component.

## Assigning agent accounts

On the machine doing the work, open **AI accounts**. Use **Add profile** for
each provider and complete its normal CLI sign-in. The system profile uses
the current CLI session. Named profiles use private directories under
`~/.shed/accounts`, scoped with `CODEX_HOME` or `CLAUDE_CONFIG_DIR`. The app
stores local profile names. It does not import provider credentials or send
them to the sync server. Keep that directory outside your Git checkout.

The desktop selection applies to subsequent local turns across projects.
For a paired device, stop the runner and open **Runner accounts on this
computer** under **Runners** on that device. Assign each member the local
profiles they may use. Restart the runner there to apply changes. A different
machine must sign in separately.

For a headless runner, copy the public member ID beside the key in Team sync. Never put
an API key in a mapping. For example, replace `MEMBER_ID` and the server and
checkout paths in these commands.

```sh
shed-agent --login codex --account art
shed-agent --login claude --account art
shed-runner --server https://sync.example.org --repo "/path/to/project" --account MEMBER_ID:codex=art --account MEMBER_ID:claude=art
```

Use `owner` for the owner and `default` for a provider's system CLI session.
Without an owner mapping, only the owner can use both system sessions by
default. As soon as you assign one provider to an identity, any other
provider for that identity must also be explicitly assigned. This includes
cross-provider delegation. Other members without mappings can run approved
actions but cannot use agent accounts. The sync server supplies the
authenticated member ID. The runner ignores client profile selections.

The runner saves mappings locally per server and checkout. Omitting
`--account` reuses the saved list. Providing it replaces the entire list.
Use `--clear-accounts` to return to the initial policy. To sign out locally,
run `shed-agent --logout codex --account art` or use **Sign out** in the app.
Profiles select the CLI session. Use separate operating system users or
machines when users should have different filesystem permissions.

## Trust and data

Use a dedicated, unprivileged user on a machine you control. A runner executes
code as that user, including project scripts and Git hooks. A worktree does
not isolate processes. Only trust a server operator and members who should
have that level of access. Keep secrets outside the checkout and process
environment. The runner initiates outbound connections. Use HTTPS between
machines. HTTP is accepted only on loopback.

The server stores hashed pairing codes and device keys. A pending device
cannot claim work. The server sees job inputs, tool output and resulting
changes. Chat history, project docs, uploaded files and non-ignored changes
travel with an agent request. Actions receive a workspace snapshot without
chat history. The server drops the job payload on claim. Results and logs are
eligible for cleanup after 24 hours. Normal team history has separate retention.

## Handoff and limits

A runner accepts one job at a time. Different runners can work on different
workspaces concurrently. It checks out the caller's commit in a temporary
detached worktree, fetching origin if necessary. Push the base commit first
or copy the Git history to the runner. The caller's changes are applied and
the resulting tree hash must match before execution. Use consistent Git LFS
and line-ending settings. The runner removes ignored output with the temporary
worktree unless you have configured a build output above.

After the job, Shed returns a binary Git patch against that exact snapshot.
Changed local files block application. Review the attached patch instead.
Keep large assets in Git or LFS. Each patch is limited to 24 MiB encoded,
previews and uploads to 12 MiB each, and a request to 48 MiB. Progress logs
are bounded to about 4 MiB per job. Missing heartbeats expire a job after one
minute, including time spent restarting the server. A runner that cannot
reach sync for 45 seconds stops the job. The server rejects late results
even if nobody checked the job during the outage. Work is never automatically
repeated. If delivery fails, check the
runner terminal for a retained worktree before retrying.

If the desktop exits during a build or agent job, reconnect to the original project and account and open the interrupted message. **Watch progress** follows the existing job through short disconnects. **Stop watching** leaves it running. **Retrieve runner result** collects the completed reply, previews and patch for review without applying edits.

**Cancel runner job** retries a lost reply up to twice. If cancellation stays unconfirmed, check the original job before starting another build. A disconnected runner can take time to stop even after the server records the cancellation.

Previous tool summaries accompany remote chats. Raw earlier command output stays on the client. If a stopped job left edits, the runner prints its retained checkout path. Inspect it using `git worktree list` and commit or copy any needed changes before removing the checkout with `git worktree remove PATH`.

## Verification

On Windows, build the desktop with its bundled UI and the debug worker,
then run `bun run sync:compile`,
`bun build --compile sync/runner.ts --outfile out/shed-runner` and
`node tests/runner-progress.mjs`. Set `SHED_EXE` and `SHED_WORKER` for
custom binary paths. The test pairs a disposable clone, interrupts status
requests, retries a failed ZIP lookup, and checks cancellation and missing
output. It restarts the desktop mid-export and retrieves the original result.

On any platform run `bun test tests/runner-client.test.ts` to simulate
sleep, lost access, older servers, late cancellation, local conflicts and
missing output during recovery without requiring a desktop or provider.

With the UI built and Playwright installed, run `node tests/runner-recovery.mjs` to check a real local sync restart, stale heartbeat, ZIP upload, lost cancellation reply and account change using a simulated runner.

Build the debug worker with `cargo build --manifest-path src-tauri/Cargo.toml --bin shed-agent`.
Run `bun test sync/runners.test.ts` for enrollment, access, cancellation, log
pagination, concurrent devices, archived builds, retries and Git patch round trips. Set `SHED_WORKER`
to use another worker binary. On Windows this also runs a fixture provider.
Use `bun tests/runner.ts --live` only to exercise an authenticated local Codex
session. It uses a disposable repository and consumes real provider usage.
