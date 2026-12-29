# Shed sync

Run one optional service per trusted team. A server key grants access to all projects on the server. Each device owns its Git checkout, agent sessions, workspace state and local drafts. The server persists shared events and attachments. It has no Git checkout, agent credentials or command execution endpoint. A chat message from another device cannot start a local agent through this service.

## Host it

For private use in the desktop app, go to **Settings > Host sync > Start private server**. Choose **Open server projects** to share a checkout or connect to a saved project. Turn on **Start when Shed opens** to reconnect on startup. Stopping the server or quitting Shed pauses sync. Each port has its own data folder at `~/.shed/servers/private/<port>`. Stop the server before backing up the whole folder, including its private `owner.key`. Keep that file private and restore it with the matching database.

The managed service listens on 127.0.0.1. Other computers need an HTTPS reverse proxy and the external URL. In **Invite to server**, enter the public HTTPS address. Shed checks that it reaches this server from your device without sending your key. Teammates still need network access. **Test on this computer** creates a real, single-use membership link for local testing. Never send that link to another device. For a server that stays online after Shed exits, use the standalone service below. **Manual terminal server** retains the separate terminal-managed setup and saves its own first-launch key in `~/.shed/servers/PORT/owner.key`.

The desktop stores an account handle and authenticates with a new session token each time the managed server starts. Runners pair once and keep their own credentials. Use the default user profile folder or ensure only your account can access a custom `SHED_SERVERS` path. On Windows the folder inherits its parent's permissions. The private key requires a filesystem supporting hard links.

For a Linux server behind a domain, follow the [Docker Compose guide](../docs/docker.md). The instructions below cover running the server directly.

Use `bun run sync` from the repository root or build a self-contained executable for the current host with `bun run sync:compile`. Run the resulting `shed-sync` binary in a private, writable location outside a public web root. No database or object storage service is required. The server uses Bun's [SQLite integration](https://bun.sh/docs/runtime/sqlite).

Example PowerShell setup for a fresh instance:

```powershell
$env:SHED_DATA = Join-Path $HOME "ShedData/Workshop"
bun run sync
```

1. Open the address printed by the server, usually `http://127.0.0.1:4320`. This public setup page does not show keys or accept sign-ins.
2. On a fresh install, open `owner.key` privately in the data folder (`$HOME/ShedData/Workshop` above, otherwise `.shed-sync` by default). Save the key in a password manager. Keep the whole data folder outside any repository, accessible only to your account. The filesystem must support hard links to create a generated key.
3. In Shed open your repository, choose **Server projects** and add the server address and your nickname. Select **API key**, paste the key and choose **Connect server**. Choose **Share with server**, check what to include and select **Share project**. Send each teammate a private invitation.

If you set `SHED_OWNER_KEY` before first launch, use that key. Supplying a different value on startup rotates the owner key. Use 24 to 256 random printable ASCII characters without spaces, such as a 64-digit random hex string. Keep it out of logs and shell history. The database stores key and invite hashes. Existing servers, including restored backups, retain their owner hash when no variable is set. Editing or deleting `owner.key` does not change it. After rotation an older key file is obsolete. If the key is lost, set a new private runtime key and restart the service.

If first launch is interrupted, restart using the same folder. Shed recovers a staged key only when its hash matches the database. A pre-existing key file alone cannot claim ownership. Check that you selected the right database before setting a new runtime key. On a filesystem without hard links, provide `SHED_OWNER_KEY` on first launch.

Complete unmatched `owner.key.*.tmp` files can belong to a different database. Keep them private until you verify your volume and backups. If Shed warns that a staged key matches the database but a different file occupies `owner.key`, stop the service, back up both files privately, move the conflicting file out of the data directory and restart. A recoverable staged key must have only one link and owner-only permissions.

- The server owner can create projects from Server projects. The original project stays at the server root for existing clients. A fresh server reserves Default for that route. Each additional project has a unique ID, SQLite database, event stream, presence and runner registrations. All projects share a key directory and storage backend. Keep the entire data directory between upgrades. Its default is `.shed-sync` relative to the working directory.
- `SHED_HOST` defaults to `127.0.0.1` and `SHED_PORT` defaults to `4320`. Use a private HTTPS reverse proxy for remote access. Allow uploads up to 64 MiB and long polls of up to 25 seconds. Keep authorization headers intact and out of logs. Limit requests and storage at the host. A single server process owns the database and live notifications.
- `SHED_ORIGINS` optionally replaces the comma-separated browser allowlist. Defaults include `http://tauri.localhost`, `https://tauri.localhost`, `tauri://localhost`, and the localhost and 127.0.0.1 HTTP origins on ports 1420, 4317 and 5173. Native clients without an Origin header still need a valid token.
- [Back up and restore](../docs/backups.md) while stopped. The event log is append-only. Removing a card or revoking a key does not erase prior events or downloaded copies. There is no automatic garbage collection or storage quota.

## Manage server projects

Use the pencil beside a server address to give it a name on this device.
The name stays local and is separate from your nickname, project names
and credentials. Search by name or address under **Server projects** or
in **Switch project**. Check the actual server address before linking a
folder or sharing access. Choose the pencil again to change or remove
the name. Forgetting the server also removes the local name.

Each checkout keeps its own sign-in. Editing a saved server key does not switch every project. When you open a project with a different key from **Server projects**, choose **Keep project sign-in** or **Use server sign-in**. A replacement key must connect to the original project before Shed changes the link. Confirm only a key issued to you. Pending edits and attachments resume under that key. If the server is unreachable, keep working under the existing sign-in and retry when online.

To replace a key across several projects, select the other projects in the sign-in prompt. They must have a verified link to the same server database, prior key and nickname. Open projects sync immediately. Closed projects keep their own uploads and sync the next time you open them. Paused connections, older profiles without a verified server ID, busy projects and projects with several linked folders need individual review. If the server restarts during this step, reopen **Server projects** and check any skipped projects. Shed never moves a queue to another server, folder or project.

Authenticated `GET /v1/session` responses include `serverId` (the permanent root project ID) and `instance` (random per process). For a group update Shed verifies these IDs and the new membership on each project before changing that sign-in. Older servers support one project at a time. Once a database identity is recorded, keep the server updated so it can confirm that identity.

Before upgrading to a server with archiving, stop the server and back up the complete data directory plus remote media. The first launch migrates the project table. Downgrading that database is unsupported. Older binaries ignore archives and may expose paused projects or fail to create new projects. To roll back, restore the pre-upgrade backup and matching media while stopped. Changes made after the backup will be absent.

In **Server projects**, owners can open the menu next to a shared project to rename or archive it. Names and Git remotes remain reserved while archived. If the current folder matches an archive, choose **Restore** to reuse the existing project instead of sharing it again. Renaming a project changes its display name only. Project IDs, connection addresses, local folders, Git remotes and history stay the same.

Archive pauses sync, invitations, public playtest downloads and runner access. Finish uploads and finish or cancel runner jobs first. An archive does not delete data, revoke member keys or interrupt downloads already in progress. In **Archived**, the owner can choose **Review links** to revoke pending invitations or shared downloads without reopening the project. Restoring it reactivates remaining links until their original expiry.

Linked clients keep queued edits on the device and retry automatically after restore, even across a restart. Keep the same server address, key and local profile. Older clients may report an offline or temporary connection error. To restore, use an updated desktop with the owner key. Old servers without archive support do not show these controls.

## Connect a team

1. In **Server projects**, add the server address, nickname and API key, then choose **Connect server**. Select a project and review the folder before linking it. Owners can also choose **Share with server**. Team chats and tasks stay separate from the local project. Both can use the same Git checkout. For runners, copy the exact project URL shown in **Settings > Team sync**, including any `/p/<id>` suffix.
2. As owner, choose a member label and create a 24-hour, one-time invitation. Send the link privately. Paste it on the **Open a project** screen or under **Server projects > Add server**. Check the destination, enter a nickname and accept. The link opens that project's folder choice, but the new member key grants access to the whole server. If acceptance is interrupted, choose **Retry invitation** in the same window within 10 minutes. For an unavailable link, request a replacement and choose **Use another invitation**. Ask the owner to revoke any unused sign-in first.
3. Everyone with a valid key can read the entire project history, download its media and append updates. The server stamps events and presence with the key ID and label. Issue a separate key per person. Nicknames and device IDs remain self-declared. This is a trusted-team service. The server and storage provider can read shared content. Review agent transcripts, tool output and attachments for secrets. The desktop stores the API key locally in IndexedDB for reconnect. Cursor and unsent typing text each require opt-in.
4. To transfer work, commit and push a branch through Git. Share the revision and selected conversation. This also sends earlier messages, replies, tool activity and attachments from that thread. Drafts and local checkpoint IDs stay local. Wait for the sync outbox to drain before signing off. Your teammate can fetch that branch, verify the revision, restore LFS files, open the conversation and run the project locally while your device is offline. Without a Git remote, transfer Git objects separately. This service cannot recover unpushed edits.
5. To copy local tasks and docs, open **Team work > Copy local work** in the team project. For items created while disconnected from that project, including licenses, open **Team sync > Share local changes**, select the records and choose **Share selected**. This includes attachments. The desktop does not automatically upload older local records on connect.
6. The client queues events and media in IndexedDB. A queued upload survives a restart and resumes when the same origin, project, device ID and API key reconnect. Keep local site data and credentials until it drains. Network, authentication, rate limit and server failures retry in order. Permanent request errors such as HTTP 413 move to Rejected uploads in Team sync. Retry files before dependent messages, or discard the rejected uploads. Oversized files or events are rejected before enqueue. Disconnecting stops network activity and leaves unsent data on the device.

To resume a disconnected project, open **Server projects**, choose the saved project and select **Reconnect** for the original folder. Review the account before resuming uploads. If an older server cannot list projects, open that offline project and use **Settings > Team sync > Reconnect without a project list**. This accepts a key for the original server and project only.

### Recovering a lost invitation response

For API clients, generate a fresh random 32-byte `claim` per invitation and encode it as 64 lowercase hex characters. Treat it as a secret. If the reply is lost, resend the same code and claim to the exact same server and project path within 10 minutes. Shed can return the original member key while it is active. The server stores a receipt digest, random salt and member and project IDs. It never saves the plaintext claim or member key. Never log the code, claim or response. A different claim cannot replay a consumed invitation. Older clients without claims and older servers without receipts require a replacement invitation if a response is lost.

## Start without a Git host

For a small project without a configured remote, its server owner can offer
one starting checkout to anyone with a server key.

1. Commit the work on main or master in the primary checkout. Share the
   project in **Server projects**. Sharing alone does not publish code.
2. In **Settings > Team sync**, choose **Review project copy**. Check the
   branch and commit, and review the entire reachable history yourself,
   including merged branches, deleted files, messages and author emails.
   The app rejects common credential files and some token patterns but
   cannot detect every secret. If safe, confirm and choose **Publish copy**.
3. On the other computer, connect in **Server projects**, choose the
   project, then **Download a copy**. Choose a new folder name, check the
   commit with the owner and confirm. Trust both the server and the owner.
   The client verifies the download and Git objects. This checks integrity,
   not authorship. Alternatively, choose **I have the folder** with your
   own trusted Git checkout.

The server stores one copy in the project database, including when media
uses R2. The owner can replace or remove the download. Previous downloads
and backups remain. Existing checkouts do not update. The copy contains
only committed history, excluding unrelated branches, checkout settings,
hooks and local edits. No Git remote is added. Use a shared Git remote for
ongoing transfers, large games, Git LFS, submodules or custom filters.

Copies require a complete SHA-1 history on main or master, portable regular
files and directories, at most 4096 Git objects, 16 MiB packed, 48 MiB
expanded and a checkout up to 48 MiB. Update older servers if the download
option is unavailable. Test the Windows owner and member flow with
`bun run sync:compile` and `node tests/project-bundle.mjs` after building
the desktop with its bundled UI.

## Optional private R2 or S3 storage

In **Team sync**, owners see free space on the server data volume, including a separate file volume if present. A warning appears below 1 GiB or 5% free. This is the filesystem view available to the server process. Hosting quotas can be lower, and separate mounts may share a pool. Directory scans skip symbolic links and report unknown totals when a managed directory or object is a link. Check the hosting provider before a large upload. A migration retains the source files, so switching to a bucket will not immediately free disk space.

Open **Storage breakdown** for an on-demand snapshot across all projects. Server figures use file lengths for SQLite databases and logs and for managed local objects, including retained copies. They exclude unrelated files and backups. Indexed sizes count identical bytes once across projects. Attachments include files from chat, tasks and docs. Build parts include runner and playtest uploads, even unfinished ones. Files used by both are counted separately. Bucket figures reflect indexed data only. Check your provider for retained versions, actual usage and limits. These checks do not read file contents, contact the bucket or delete data.

By default the server starts a private S3 service on a random loopback port. It supports signed object GET, HEAD and PUT requests for this project's attachments. Credentials rotate at each launch. Local data stays in `files/` below the server data directory. Existing files work in place. No separate daemon or cloud account is required.

For shared projects we recommend a private hosted bucket. The owner can configure it in Team sync under **Attachment storage**.

1. Select **Connect S3 or R2**. Enter the HTTPS endpoint origin, bucket name, region, access key ID and secret. Use credentials scoped to this bucket. Everyone connected can see the bucket details and key ID. The server never returns the secret.
2. Select **Verify and connect**. The server writes and reads a small random test object under `shed/<project-id>/probe-<uuid>` and attempts to remove that probe. Without deletion rights the probe can remain in the bucket. Verification alone leaves attachments on the original storage.
3. Select **Migrate to hosted bucket**. Each indexed attachment at `shed/<project-id>/<sha256>` must pass size and SHA-256 checks at the destination before the server switches. Downloads continue from the source. Uploads queue for retry. Cancellation, failure or an interrupted server leaves the original source active. Retry to recheck existing copies and finish.
4. To return to standalone storage, use **Migrate to local server** before taking the hosted bucket offline. After completion, disconnect the bucket or configure another one. The server keeps source objects but subsequent uploads go only to active storage. Inactive copies can become outdated.

Back up SQLite, `storage.key` and your files together. The server encrypts client-supplied secrets with a random key in `storage.key`. Limit access to the entire data directory, including backups. Anyone with both files can recover the credentials. If the key file is lost, reconnect the original bucket with fresh credentials.

Alternatively, set these variables at startup for [Bun's S3 client](https://bun.sh/docs/runtime/s3). A fresh server uses the specified bucket immediately. An existing local server requires migration. Stored client credentials take precedence. Remove the environment settings before disconnecting a bucket.

| Variable | Value |
| --- | --- |
| SHED_BUCKET | Private bucket name |
| SHED_ACCESS_KEY_ID | Bucket credential ID |
| SHED_SECRET_ACCESS_KEY | Bucket secret, held only by the server |
| SHED_ENDPOINT | For [Cloudflare R2](https://developers.cloudflare.com/r2/api/s3/api/), `https://<account-id>.r2.cloudflarestorage.com` |
| SHED_REGION | Defaults to `auto`. For AWS, use the bucket region. |

Downloads pass through the authenticated service. SQLite remains the metadata index. Client configuration accepts HTTP loopback endpoints only when the server sets `SHED_ALLOW_LOCAL_S3=1`. The tests use a local S3 protocol fixture. Verify your provider's path-style S3 support, credentials and bucket permissions before relying on remote storage.

## Checking compatibility

The status bar shows your Shed release. Open **Team sync** to see the server
release and protocol for the current connection. Use **Check compatibility**
beside a server address before entering an API key or invitation. Each client
checks its own server. A blocked connection does not disable another server.
Different release numbers work together when the server supports the
client's protocol. Run `shed-sync --version` to identify a server binary
without opening the database. Local builds show `+local`. Published builds
include the release tag after the plus sign.

If a previously linked server becomes incompatible, work stays local and the
outbox waits for a successful handshake. Keep the saved link and site data.
Upgrade the app when its protocol is below the server minimum. Upgrade the
server when its newest protocol is below the client's. A server without
version metadata also needs an update. If the server is current, check that
the reverse proxy forwards the version path and headers in both directions.

When upgrading a deployment from before version reporting, let jobs finish,
drain uploads and stop runners first. Stop the server, back up its data
directory, then start the new server with that same directory. Upgrade and
restart runners with their existing state directories and update desktops.
Existing pairing keys and approvals survive. Each paired device stays
unavailable until it reports a compatible protocol. A legacy server can
return 401 for the public version check even with a valid saved API key.
Updating the server resolves that case without rotating keys.

### Returning online

Open **Sync status** to check how many updates and files are waiting.
Keep working while Shed reconnects, or choose **Retry now** after the
network or server returns. Retry uses the existing queue. Multiple edits
can reference one pending file upload. If edits overlap, open **Review
copies** and compare the versions before combining them.

The desktop adds a file index to the local upload queue when it first
opens it. This keeps existing pending and rejected uploads. Older desktops
that require version 1 of the queue cannot open the updated database.
If you reinstall an older release, return to a current desktop to finish
syncing. Clearing application data deletes the local queue.

## Playtest links

Export a runnable build for the tester's operating system. ZIP the executable and all required data files together, leaving out credentials, debug secrets and unrelated source files. In **Share project > Share a playtest**, choose that ZIP, check the label and set the lifetime. The label starts with the current branch and revision. It is editable and does not verify how the build was produced.

Copy the link immediately. Only its hash is stored. Anyone with the URL can download the ZIP without a key until it expires or a member revokes it. Revocation blocks new downloads. Existing copies remain usable. Use a publicly reachable HTTPS address for remote testers.

Archives up to 8 GiB use 8 MiB parts with automatic retries. The active storage backend holds build data alongside attachments. Expired and revoked links and interrupted uploads become eligible for cleanup once their parts have been idle for 24 hours. Active links and ordinary file references protect shared parts. Cleanup runs in batches and requires delete access on hosted storage. Previous migration sources and backups are retained.

## HTTP API v1

The base URL is the server address followed by `/v1/`. Send `Authorization: Bearer <key>` on every request except version checks and invitation redemption. Send JSON by default. Timestamps are Unix milliseconds. Errors use `{"error":"message"}`. Reject redirects and use HTTPS outside loopback. A mobile client can implement this protocol without desktop dependencies.

Start with unauthenticated `GET version`. The client protocol must be at least
`minimum` and at most `protocol` from the response. Subsequent requests send
`X-Shed-Protocol: 1` and `X-Shed-Version` with the client release. The server
returns those headers for its own release and maximum protocol, plus
`X-Shed-Min-Protocol`. On HTTP 426 pause writes and negotiate again before
retrying. Do not remove pending events. Older callers of the basic v1 API
without headers are treated as protocol 1. Runners must send both headers.

| Method and path | Request and result |
| --- | --- |
| GET version | Public. Returns `{release,protocol,minimum}`. |
| GET projects | Any member lists `{id,name,repo,path}` records. Append the selected path to the server URL before adding `/v1/` for project requests. |
| GET projects?view=directory | Members get their owner flag, active projects, archivedCount and the unused root ID if present. Owners also get an `archived` array with the same project fields. Legacy servers return the original array. |
| POST projects | Owner only. Send a name and optional credential-free Git remote. Duplicate names and equivalent HTTPS/SSH remotes return 409. |
| POST projects/:id/settings | Owner only. Send `previousName`, `previousArchived` and either `name` or `archived` (boolean). Returns project fields and `archived`. On 409 refresh before retrying. Archived project endpoints return 503 to preserve queued uploads. |
| POST diagnostics | Test a temporary storage write and read. Returns backend, object count and bytes. |
| POST playtests | Send `{name,revision,days,parts}` with ordered uploaded part hashes. Returns a single-use disclosure of the download token. |
| GET playtests | List active links and download counts without tokens. |
| GET invites | Owner lists unexpired invitations as `{id,label,expires}` without codes. |
| DELETE invites/:id | Owner revokes an unredeemed invitation in this project. Owners can list and revoke invitations and playtests even during archive. |
| DELETE playtests/:id | Revoke a playtest. |
| GET playtests/:token | Public download page. Append `/download` for the ZIP stream. |
| GET session | Returns `{project:{id,name,repo},owner,storage,version}`. Pin the project ID. |
| GET storage | Returns active storage (`local` or `remote`), public bucket metadata, file count and bytes, and `migration:{state,target?,copied,total}`. Owners also get `capacity.database` and optionally `capacity.files` for a separate volume. Each is `{free,total}` in bytes or null if unavailable. Poll during a move. |
| GET storage/usage | Owner only. Returns local `objects` and `databases` bytes, `indexed:{attachments,builds,shared,other}` bytes and `checked` in epoch milliseconds. Unavailable totals are null. The scan budgets five seconds and 100,000 entries per local directory. Concurrent uploads can change sizes during a scan. |
| PUT storage/remote | Owner sends `{endpoint,bucket,region,accessKeyId,secretAccessKey}`. Returns storage status or 422 if verification fails. |
| POST storage/migrate | Owner sends `{target:"local"}` or `{target:"remote"}`. Returns 202 and storage status. A busy server returns 409. |
| POST storage/cancel | Owner requests cancellation at the next transfer boundary. Returns storage status. |
| DELETE storage/remote | Owner removes hosted credentials after migration to local storage. Returns storage status. |
| POST join | Send `{code,claim?}` without a bearer token. Returns `{project,path,id,key}`. Persist the server-wide member key securely. |
| POST invites | Owner sends `{label}` and receives `{code,expires}`. |
| GET keys | Owner receives a list of member `{id,label}` records. |
| POST keys | Owner sends `{label,key?}` and receives `{id,key}`. Omit the key to generate it. |
| DELETE keys/:id | Owner revokes a member key. |

The remaining paths are relative to `/v1/projects/<project-id>/`.

Use `PUT parts/<sha256>` for a playtest chunk. Send the raw bytes in the request body.

| Method and path | Request and result |
| --- | --- |
| POST events | Append one JSON event, at most 1 MiB. Returns `{seq}`. Retry with the identical serialized body and ID. An exact retry in the same project returns the original receipt and keeps the original author, even after key rotation. Conflicting reuse returns 409. |
| GET events?after=0 | Returns `{events,more,revision,peers?,projectName?}` in increasing server sequence, up to 100 events. Each row has `seq` and server `created`. |
| POST presence | Send `{deviceId,nickname,branch,thread?,typing?,x?,y?,files?}`. Coordinates are fractions from 0 to 1. Send heartbeats every 10 seconds. Profiles expire after about 30 seconds. |
| DELETE presence/:deviceId | Clear this device's presence. |
| PUT files/:sha256 | Send raw bytes using their lowercase SHA-256 hex digest in the path. Returns `{id,size}`. Existing objects deduplicate. Maximum 64 MiB. |
| GET files/:sha256 | Download raw bytes and verify the checksum locally. |

Start replay at sequence zero or the last durably applied sequence for this project. Commit the cursor with local state. Follow `more` immediately. Otherwise long-poll with `after=<seq>&revision=<revision>&wait=20`. Omit revision after reconnect to refresh peers. Replace the peer list when supplied. Presence is ephemeral and separate from event history. Retain all unacknowledged writes, retry transport failures with backoff, and request a replacement key on 401.

Every event carries `{id,deviceId,nickname,branch,thread?,kind,payload}`. Generate a unique event ID for each logical update. Keep the payload ID stable when updating a record. Desktop messages use `kind: "message"` with a thread ID, and entries use `kind: "entry"` for tasks, docs, licenses, handoffs, settings or actions. File descriptors use `{name,hash,mark?}` after a successful upload or `{name,folder:true,source}` for a folder reference. A folder reference does not transfer files. See [protocol.ts](protocol.ts) and [the desktop session](../src/session.ts) for envelope validation and field mapping.

Use server-provided `keyId` and `label` for membership identity. Distinguish devices by the pair `(keyId, deviceId)`. The first assistant message is a snapshot. For a live update with `payload.append: true`, append just its `text` and `events` once, in sequence order. A final message without this flag replaces the live version. Large final messages include a short preview plus `transcript.json` containing the complete text and activity. For multipart transcripts concatenate binary parts in numeric order before decoding JSON.

After an unexpected shutdown, the original client reconciles its previously shared runs after replay. It sends `kind: "message-interrupted"` with only `{"id":"message-id"}` in the payload. Apply the status change only to a working assistant response with matching project, key ID, device, branch and thread. Keep the existing shared text and files. A separate observer cannot report the interruption on behalf of the original client.

Media may also include a MIME type and relative `source`. Keep the source as metadata. Do not write to the checkout based on a remote path. The desktop persists unresolved file references with its cursor, downloads up to three objects concurrently, verifies bytes, and saves the results in IndexedDB. Later updates continue to arrive during downloads. Choose Retry in Team sync if media storage fails. Continue without file skips remaining downloads for that update on this device. Completed files stay available.

An unreadable or oversized local attachment becomes exactly `{"unavailable":true}`. Never include the local path, filename, annotation or error with that placeholder. The rest of the conversation and revision can still transfer. The desktop marks a message as shared after receiving its final echo from the server. An upload refused by the host can be retried from Rejected uploads or shared again after discarding its rejected queue entries.

Use an entry with `type: "handoff"`, the pushed revision hash as its `body`, and the same branch and thread in the envelope and payload.

The `workspaces` event contains a list of `{branch,title,head?}` records for visible workspaces on one device. The optional commit ID can describe an unpushed commit. Compare it with the Git remote before offering updates. A cached remote reference alone cannot establish that the branch still exists.

Tasks, docs and licenses include a new unique `revision` per edit and a `baseRevision` matching the last seen revision. Apply updates in server sequence order. Keep the latest local draft visible during older echoes and reconcile offline edits after reaching the final replay page. Resume a stored cursor only for the same project ID. When a base differs from the accepted revision, the desktop keeps a separate conflict copy under `conflict-{projectId}-{seq}`. Edits from a stale local form also save to a new record. Review both copies and archive the redundant one after combining changes. Other entry types use whole-record timestamp ordering.

Example team reply:

```json
{
  "id": "update-42",
  "deviceId": "phone-7",
  "nickname": "Sam",
  "branch": "art/props",
  "thread": "review-14",
  "kind": "message",
  "payload": {
    "id": "message-9",
    "title": "Check the counter",
    "role": "comment",
    "parent": "message-8",
    "text": "The new plate is easier to see.",
    "events": [],
    "files": []
  }
}
```

## Verification

Run `bun test sync/server.test.ts`. After installing dependencies, set `CHROMIUM` to a Chromium executable or use Playwright's installed Chromium, then run `node sync/browser.mjs`. Set `SHED_SCREENSHOTS` to a local output directory to capture the connection and owner panels. After building the UI, run `node tests/sync-restart.mjs` to exercise interrupted uploads, dropped receipts and offline edits across server restarts. Tests create temporary loopback services and use disposable credentials. No live bucket or game repository is required.

Use `node sync/browser.mjs --compiled` to run the same checks against a temporary standalone server executable.

## Linux and macOS

Select the archive named `shed-vVERSION-sync-OS-ARCH.tar.gz` from [Releases](https://github.com/overiit/shed-tool/releases/latest). Choose `linux` or `macos` and `x64` or `arm64`. Use arm64 on Apple Silicon. Linux packages target glibc. For other environments, build on the host with Bun. The downloads are unsigned. Verify the archive against SHA256SUMS before extracting it.

```sh
umask 077
tar -xzf shed-v*-sync-linux-x64.tar.gz
export SHED_DATA="$HOME/.local/share/shed/workshop"
./shed-sync
```

Keep the data directory between upgrades. Stop the service and back it up before replacing the executable. Use the same private directory and credentials on restart.

After building locally, `node tests/server-smoke.mjs` checks event and file persistence across two launches on loopback with temporary data. To exercise a disposable bucket, set the storage variables above and add `--bucket`. The test leaves one small object and prints its key for cleanup.
