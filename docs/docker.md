# Host Shed sync on Linux

Use one Compose service and one local data volume for the whole team. The server stores shared history and files. Git, agent sign-ins and any [paired runners](../sync/RUNNERS.md) live separately. These instructions use Docker Engine 28 or newer, Compose v2 or newer and a reverse proxy running on the same host.

## Coolify

1. Create a Docker Compose application from `overiit/shed-tool` on `main`. Set the base directory to `/` and Compose location to `/compose.yaml`. Use only that file. Keep the existing resource and its data volume if redeploying.
2. Keep the named volume mounted at `/data`. On a fresh service you can leave `SHED_OWNER_KEY` blank. Shed creates a private owner key in the volume. If you already have a runtime owner key, keep using it. Never set secrets as build arguments.
3. Point DNS to the host. Under Domains, route the `sync` service to internal HTTP port `4320`, for example `https://sync.example.org:4320`. Coolify terminates TLS. Leave host port mappings empty. See [Coolify Compose domains](https://coolify.io/docs/applications/builds/docker-compose).
4. Deploy and visit `https://sync.example.org`. The page explains how to connect. It never accepts or displays a key. For an automated check, `curl -fsS https://sync.example.org/v1/version` should return a release and protocol.
5. For a generated key, open the authenticated [Coolify Terminal](https://coolify.io/docs/core/infrastructure/servers/web-terminal) for the running `sync` container. Use a private, unrecorded shell. This command displays the key to you. Save it in a password manager and close the session. Keep it out of deployment logs, screenshots and support tickets.

```sh
cat /data/owner.key; echo
```

If Terminal access is disabled or recorded, use a secret from your password manager as the private runtime variable `SHED_OWNER_KEY` and redeploy. Use a new random 64-character hexadecimal string. Container administrators can inspect runtime variables. Setting a different key rotates owner access. An older `owner.key` then holds a retired key. Keep the new one separately.

After an interrupted setup, restart with the same volume. Shed finishes installing a staged key only if the database already holds its matching hash. If startup reports an existing key without a matching server, check the volume before proceeding. Never delete the database to reset access. When the filesystem does not support hard links, set `SHED_OWNER_KEY` privately instead of generating a key on the volume.

### Connect as owner

If you use Cloudflare, verify [origin encryption](#cloudflare-and-coolify) before entering any key or invitation. Shed cannot see how a public proxy reaches your server.

Open your local project in Shed. Choose **Server projects**, then **Add server** if another one is already saved. Paste the HTTPS address without `:4320` and choose **Check connection**. This checks the public version endpoint without using a key or consuming an invitation. Once compatible, enter your nickname and select **API key**. Paste your private key in Shed and choose **Connect server**.

Choose **Share with server**, review the name and items to include, then choose **Share project**. Only the owner can create a server project. Use a Git remote to share pushed changes or publish a committed copy under **Settings > Team sync**. Invite each teammate separately. Members have access to every project on this server.

### Cloudflare and Coolify

After each change, retry **Check connection**. For a linked project use **Settings > Team sync > Check compatibility**. A successful public check does not verify your account.

| Result | Next step |
| --- | --- |
| Redirect loop | Check Cloudflare encryption mode and HTTPS redirects as described below. |
| Login page, HTTP 401 or 403 during the public check | Verify the domain reaches Shed. The public `/v1/version` route must work without credentials. Keep authentication on protected routes. |
| Missing version headers | Preserve `X-Shed-Version`, `X-Shed-Protocol`, `X-Shed-Min-Protocol` and `Access-Control-Expose-Headers`. Disable caching on the API. |
| HTTP 502 or 504 | Check the container health and internal port 4320. |
| HTTP 525 or 526 | Check HTTPS between Cloudflare and Coolify, including the origin certificate and hostname. |
| Protocol mismatch | Update the client or server named in the message, then check again. |

Use a valid certificate on the Coolify proxy. It handles HTTPS on port 443 and forwards HTTP to the container on the same host's private network on port 4320. Keep that internal port off the public Internet. Use TLS for any upstream connection across an untrusted network.

You can keep the encryption settings for other sites in the zone. In Cloudflare, create a [Configuration Rule](https://developers.cloudflare.com/rules/configuration-rules/create-dashboard/) matching only the sync hostname, for example `http.host eq "sync.example.org"`. Set [SSL](https://developers.cloudflare.com/rules/configuration-rules/settings/#ssl) to **Full (strict)**. Alternatively, route this hostname through a [Cloudflare Tunnel with a verified HTTPS origin](https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/). Verify the origin connection before sending keys. A successful public version check alone cannot confirm origin encryption.

If `Location` points back to the same URL, check for [Cloudflare redirect loops](https://developers.cloudflare.com/ssl/troubleshooting/too-many-redirects/). Flexible mode sends HTTP to Coolify, which may redirect it to HTTPS indefinitely. If you already use Full (strict), inspect redirect and origin rules and any additional proxy in front of Coolify.

Check preflight with `curl -i -X OPTIONS -H "Origin: http://tauri.localhost" -H "Access-Control-Request-Method: GET" https://sync.example.org/v1/version`. Expect a successful response with a matching `Access-Control-Allow-Origin`. Keep browser challenges, login redirects and caching off the API routes. Shed checks compatibility without credentials and refuses redirects.

If a deployment still asks for `.shed-sync/docker/owner`, verify the deployed commit and reload the Compose definition from Git. Remove any saved owner file mount. The base file requires no local bind mounts. Plain `docker compose up` for a standalone Linux host [automatically merges](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/) `compose.override.yaml`, which provides the local key file and loopback port below. Explicit `-f compose.yaml` uses the named data volume and optional runtime key.

## A private playtest on two computers

If both devices already use the same Tailscale network, you can try Shed without deploying a public server. In **Settings > Host sync**, start the private server, open its projects and share a test repository. Choose **Invite to server**.

On the computer hosting Shed, check `tailscale serve status`. Only proceed if the HTTPS endpoint is free and the network policy permits the intended devices. Follow [Tailscale Serve setup](https://tailscale.com/docs/reference/tailscale-cli/serve) to enable HTTPS. The hostname can appear in public certificate logs. In a separate terminal, use the command shown under **How can another computer connect?** For example, with the default port run

```sh
tailscale serve http://127.0.0.1:4320
```

Paste the HTTPS address it prints into **Public server address**. Keep Shed and the terminal running. Create a one-time invitation and send it privately. Everyone who joins can access all projects on this server. Each teammate needs their own Git access or a copy of the project.

Press Ctrl+C in that terminal before stopping Shed. Check `tailscale serve status` again so the port cannot forward to a different application. This does not revoke issued keys. Remove unwanted keys in Team sync.

## Standalone Linux host

In Shed, open **Settings / Host sync / Team server**. Select Docker Compose to copy a first-install command that saves the version in a private .env file. After a build failure, use **Resume after a build failure** from the original directory. For upgrades, change SHED_VERSION in that .env to match the new tag. Keep COMPOSE_PROJECT_NAME unchanged so Docker finds the original data.

### Get the server files

Use a **Shed source checkout** on your server. The game repository stays on contributors' machines. The binary downloads do not contain the Compose configuration. Install [Docker Engine with the Compose plugin](https://docs.docker.com/engine/install/), Git, OpenSSL and curl first. Use an account that can run Docker.

```sh
git clone https://github.com/overiit/shed-tool.git
cd shed-tool
git fetch --tags
tag=$(git tag --list 'v[0-9]*.[0-9]*.[0-9]*' --sort=-v:refname | head -n 1)
git switch --detach "$tag"
export SHED_VERSION="${tag#v}"
docker compose version
```

Check that `compose.yaml` and `Dockerfile` are present. Stay in this directory for the commands below. The build argument `SHED_VERSION` records the release number in the server. In a new shell, set it again before rebuilding with `export SHED_VERSION=$(git describe --tags --exact-match | sed 's/^v//')`. Untagged development builds default to a version ending in `+local`.

## Start the server

From the repository root, create a private directory for the [Compose secret](https://docs.docker.com/compose/how-tos/use-secrets/). The file must be readable by the container's non-root user. Keep its parent directory private. Save the key in a password manager.

```sh
umask 077
install -d -m 700 .shed-sync/docker
test -e .shed-sync/docker/owner || openssl rand -hex 32 > .shed-sync/docker/owner
chmod 444 .shed-sync/docker/owner
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:4320/v1/version
```

Set an optional credential-free Git remote when creating the project in Shed. To use another key file or host port, set `SHED_OWNER_FILE` or `SHED_HTTP_PORT` in a private `.env`. To rotate the owner key, replace the file with a new random key, restore its permissions and run `docker compose up -d --force-recreate --wait`. A missing or empty file prevents startup.

## Connect through HTTPS

Point your domain at the host. Allow inbound TCP ports 80 and 443 for [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy). Keep port 4320 [bound to loopback](https://docs.docker.com/engine/network/port-publishing/). Add this site to the host Caddyfile, substitute your domain and reload Caddy.

```caddyfile
sync.example.org {
    reverse_proxy 127.0.0.1:4320
}
```

For another proxy, pass both `/v1/` and `/p/` unchanged, preserve `Authorization`, `Origin` and `X-Shed-*` headers, allow 64 MiB uploads and use read timeouts of at least 60 seconds. Disable caching. Keep secrets and playtest URLs out of access logs. Allow downloads as large as your exported builds.

Check `curl -fsS https://sync.example.org/v1/version`. [Connect as owner](#connect-as-owner) with the key saved when creating the Compose secret.

## Back up and upgrade

The Compose volume `data` at `/data` holds SQLite, attachments and storage keys. Keep the Compose project name stable across upgrades. Never run two writers on one volume or use `docker compose down -v` on a live installation.

See [Backups and recovery](backups.md) for the offline procedure, including the [first upgrade from an older image](backups.md#first-upgrade-from-an-older-image), named volumes, Coolify and hosted S3. Check that the snapshot verifies, encrypt an off-host copy and keep the owner key separately before changing versions.

To upgrade after a backup, fetch and switch to the new release. Keep your existing owner file and Compose project directory.

```sh
git fetch --tags
tag=$(git tag --list 'v[0-9]*.[0-9]*.[0-9]*' --sort=-v:refname | head -n 1)
git switch --detach "$tag"
export SHED_VERSION="${tag#v}"
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:4320/v1/version
```

Compare the returned release with `$SHED_VERSION` and open a shared file. For recovery use the matching code and a fresh volume. Keep the original volume offline until you have verified project identity and attachments.

## Developer checks

`bun test tests/docker-context.test.ts` checks the server bundle against the Docker build inputs without starting Docker. It also runs as part of `bun run check`. When adding a server module, add its exact path to the allowlist in `.dockerignore` and make sure the Dockerfile copies it into the build stage.

Linux CI runs `node tests/docker.mjs` with Compose and OpenSSL. After restoring a disposable server, a loopback HTTPS proxy tests certificate and hostname verification, version headers, project creation, joining by invitation, file transfer and revocation. The test trusts only its temporary certificate for those requests. It does not modify the machine's trust store or test your public DNS and proxy settings.
