# Move or restore a Shed server

The `shed-sync` commands run on the server computer. They cover every
project in one installation. You can also use `bun sync/server.ts` in
place of `shed-sync` from the matching source checkout.

Before you start, let uploads, running jobs and storage migrations finish.
Stop runners and stop Shed sync. Disable automatic restarts. Confirm which
data folder or volume the running service uses. Keep your original data.
Use a release with these commands on both hosts.

## Files and credentials

- The backup holds SQLite snapshots of project history, tasks, access
  records, invites, runner state and indexed local media. It leaves out
  Git repositories, working copies, local drafts and unshared changes.
- A backup is **private and unencrypted**. With bucket credentials
  configured in Shed, it contains the encrypted settings and their
  matching `storage.key`. Anyone with both can recover those credentials.
  Keep the folder private and outside any Git repository or public web
  root. Encrypt it before copying it off the host.
  Back up your owner API key and environment settings separately. The
  tool excludes `owner.key` and environment secrets.
- For S3 or R2, separately snapshot the bucket while writers are stopped.
  Retain the same object keys, endpoint, bucket and environment credentials.
  Verification is offline and cannot check hosted objects. To move entirely
  to local disk, use **Attachment storage** to migrate to server disk before
  stopping the original server. Wait for verification to finish.
- Restore only your own trusted backups. Hashes catch damage, not deliberate
  replacement. Rolling back may reactivate revoked keys, links or runners.
  Review access before allowing other devices to reconnect.

## Local installation

Set `SHED_DATA` to the actual data folder. If unset it defaults to
`.shed-sync` under the current directory. Create a private parent directory
for snapshots. These commands use PowerShell.

```powershell
$env:SHED_DATA = Join-Path $HOME "ShedData/Workshop"
$vault = Join-Path $HOME "ShedBackups"
New-Item -ItemType Directory -Force $vault
$backup = Join-Path $vault (Get-Date -Format yyyyMMdd-HHmmss)
shed-sync backup "$backup"
shed-sync verify-backup "$backup"
```

Check for successful output and expected project and file counts. If the
tool reports projects without databases, confirm those were never opened.
For a project created but never opened, repeat the backup command with a
new output directory and append `--empty=ID` using the exact ID shown.
Repeat that flag for each known empty project. If there was ever project
activity, recover the original database first. Keep copies of both the
data directory and the backup until you have tested recovery.

To restore, use an absent or empty folder with an existing parent. Use the
original owner key and storage variables. Keep the previous server offline.

```powershell
$env:SHED_DATA = Join-Path $HOME "ShedData/Recovered"
shed-sync restore "$backup"
if ($LASTEXITCODE -eq 0) { shed-sync }
```

If verification fails, check disk space and permissions, then use a new
destination and a known-good backup. An incomplete restore is marked and
will refuse startup. Never remove the marker to force startup.

## First upgrade from an older image

Older images ignore the backup command and may start sync. Older servers
also lack a lock. Stop them before making a copy. For Compose, keep a raw
volume archive from the previous release before switching images.

```sh
set -eu
umask 077
old="$HOME/shed-pre-upgrade-$(date -u +%Y%m%dt%H%M%Sz).tar.gz"
trap 'docker compose start sync' EXIT
docker compose stop sync
docker compose run --rm --no-deps -T --entrypoint tar sync -C /data -czf - . > "$old"
tar -tzf "$old" | grep -Fx './shed.sqlite'
docker compose start sync
trap - EXIT
```

Recover this raw archive with the original release into a new empty volume
before starting that service. It has no snapshot inventory. On a standalone
machine, copy the complete stopped data directory, including SQLite sidecar
files. For Coolify, use a stopped-volume snapshot on the Docker host. Once
upgraded, make and verify a new backup with the commands below.

## Docker Compose

Run from the same directory and with the same Compose project name as your
installation. Use a separate named volume for snapshots. It survives
replacement of the application volume but still needs an off-host copy.
The maintenance container uses the same service image and bypasses startup.

```sh
set -eu
umask 077
vault=shed-backups
stamp=$(date -u +%Y%m%dt%H%M%Sz)
docker volume create "$vault"
trap 'docker compose start sync' EXIT
docker compose stop sync
docker compose run --rm --no-deps -T --entrypoint bun -v "$vault:/backup" sync server.js backup "/backup/$stamp"
docker compose run --rm --no-deps -T --entrypoint bun -v "$vault:/backup:ro" sync server.js verify-backup "/backup/$stamp"
docker compose run --rm --no-deps -T --entrypoint tar -v "$vault:/backup:ro" sync -C /backup -czf - "$stamp" > "$HOME/shed-$stamp.tar.gz"
docker compose start sync
trap - EXIT
```

Encrypt and store the resulting archive separately. For recovery from that
archive, first unpack your trusted copy in an empty private folder. Mount
that folder read-only at `/backup` in place of the named volume below.
Make sure the container user has read access.

Before starting recovery, save the new lowercase `COMPOSE_PROJECT_NAME` in
its deployment configuration or private `.env` and check `docker compose ls`
before each later restart. A shell export alone expires with the session.
Use a separate directory for the new configuration to avoid operating on
the old deployment. Run the stop command in the original directory before
selecting the new name.

To recover without overwriting the original, use a fresh Compose project,
the matching release, owner key and storage settings. Leave the old service
stopped. Set `vault` and `stamp` to the saved values.

```sh
set -eu
docker compose stop sync
export COMPOSE_PROJECT_NAME="shed-recovered-$stamp"
docker compose build sync
docker compose run --rm --no-deps -T --entrypoint bun -v "$vault:/backup:ro" sync server.js restore "/backup/$stamp"
docker compose up -d --wait
```

## Coolify

On the Docker host, record the exact image ID and the volume mounted at
`/data` before stopping the resource. Use the running container ID from
Coolify in `container`. This example assumes a named Docker volume.

```sh
image=$(docker inspect --format '{{.Image}}' "$container")
data=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$container")
docker volume inspect "$data" --format '{{.Name}}'
```

Confirm the volume is correct and stop the resource in Coolify. Run the
following on the same host. These commands require no API keys.

```sh
set -eu
vault=shed-coolify-backups
stamp=$(date -u +%Y%m%dt%H%M%Sz)
docker volume create "$vault"
docker run --rm --network none -v "$data:/data" -v "$vault:/backup" --entrypoint bun "$image" server.js backup "/backup/$stamp"
docker run --rm --network none -v "$vault:/backup:ro" --entrypoint bun "$image" server.js verify-backup "/backup/$stamp"
```

Resume Coolify once verified. Keep an encrypted off-host copy. To recover,
stop the original resource and provision a new empty volume. Use the same
image and snapshot values.

```sh
set -eu
new="shed-recovered-$stamp"
docker volume create "$new"
docker run --rm --network none -v "$new:/data" -v "$vault:/backup:ro" --entrypoint bun "$image" server.js restore "/backup/$stamp"
```

Configure the stopped resource to use that exact volume at `/data`. Check
the runtime secrets before starting. Never start a second copy pointed at
the same active bucket.

## Check the result

Check `/v1/version`, sign in with an existing member key, open a second
project and download an older attachment. Check a recent task and run
server diagnostics. Review pending runner jobs before restarting runners.
Once satisfied, reconnect teammates to the original domain. A new hostname
requires reconnecting each client. Keep the old copy offline for rollback.
