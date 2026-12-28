# Running work on another computer

Start with two checkouts of the same project. Git and the relevant tools (Codex,
Claude Code, Godot, a compiler) must be installed on the runner. Sign in to the
agent CLI on that computer. Keep the runner and agent executables together.

1. Connect the desktop app to your sync server. In Runners, choose Pair a device.
2. On the runner, use the displayed command with the checkout path and one-time
   code. For a first test, add an action to show the checkout status.

   ```sh
   shed-runner --server https://sync.example.org --repo "/path/to/project" --pair CODE --action "Check=git status --short"
   ```

3. Match the ID printed in the terminal with the ID in Runners. Approve access
   for the owner alone or also one trusted member key. Codes expire in ten minutes.
4. Choose Use runner for the current workspace. Send an agent request as usual
   or select a configured action. Follow progress and stop work from the chat.
5. Check the returned files in Changes and playtest locally. Select This computer
   to go back to local execution. Disconnecting resets device selections.

On later starts, omit `--pair CODE`. Commands are saved privately on the
runner. Omit `--action` to reuse them or pass a new list to replace them.
The runner accepts multiple named actions and executes only commands configured
on that computer. The GUI can pair or restart this computer with saved actions.
Set `SHED_GIT_TIMEOUT_SECONDS` to change the ten minute per-command Git timeout. If invoking the internal shed-agent protocol directly, keep stdin open until the result. Closing it cancels work. Use `--timeout SECONDS` to cap a job including setup (zero means unlimited). Use `--once` to exit after one job, `--worker PATH` to locate shed-agent and
`--state-dir DIR` to override the default private credential directory
`~/.shed/runners`. Keep that directory outside the checkout. Revoke a device
from Runners to cancel jobs and invalidate its credential.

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
and line-ending settings. Ignored build output stays on the runner and is
removed with the temporary worktree.

After the job, Shed returns a binary Git patch against that exact snapshot.
Changed local files block application. Review the attached patch instead.
Keep large assets in Git or LFS. Each patch is limited to 24 MiB encoded,
previews and uploads to 12 MiB each, and a request to 48 MiB. Progress logs
are bounded to about 4 MiB per job. Missing heartbeats expire a job after one
minute. Work is never automatically repeated. If delivery fails, check the
runner terminal for a retained worktree before retrying.

Ignored outputs such as build directories stay on the runner and are removed with the temporary checkout. Save exports separately if needed.

If the desktop exits during a job, reconnect to the same server and open the interrupted message. Choose **Cancel runner job** to stop a job still running, or **Retrieve runner result** to collect a completed reply, previews and patch for review. This does not apply the patch automatically.

Previous tool summaries accompany remote chats. Raw earlier command output stays on the client. If a stopped job left edits, the runner prints its retained checkout path. Inspect it using `git worktree list` and commit or copy any needed changes before removing the checkout with `git worktree remove PATH`.

## Verification

Build the debug worker with `cargo build --manifest-path src-tauri/Cargo.toml --bin shed-agent`.
Run `bun test sync/runners.test.ts` for enrollment, access, cancellation, log
pagination, concurrent devices and Git patch round trips. Set `SHED_WORKER`
to use another worker binary. On Windows this also runs a fixture provider.
Use `bun tests/runner.ts --live` only to exercise an authenticated local Codex
session. It uses a disposable repository and consumes real provider usage.
