export const repository = "https://github.com/overiit/shed-tool.git";
export const dockerGuide =
  "https://github.com/overiit/shed-tool/blob/main/docs/docker.md#back-up-and-upgrade";
const start = [
  "docker compose up -d --build --wait",
  "curl -fsS http://127.0.0.1:4320/v1/version",
];
const cleanEnvironment = [
  "set -eu",
  "unset SHED_OWNER_KEY SHED_OWNER_FILE SHED_HTTP_PORT SHED_VERSION",
  "unset COMPOSE_PROJECT_NAME COMPOSE_FILE COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE",
];
export const resumeServer = [
  "(",
  ...cleanEnvironment,
  "cd shed-tool",
  'for f in .env .shed-sync/docker/owner; do test -s "$f" || { echo "Missing $f. Restore your original file. Do not generate a new key."; exit 1; }; done',
  ...start,
  ")",
].join("\n");

export function installServer(version: string) {
  const release = /^\d+\.\d+\.\d+$/.test(version) ? version : "0.2.24";
  const tag = "v" + release;
  const commands = [
    "(",
    ...cleanEnvironment,
    "umask 077",
    'for tool in git curl docker openssl install; do command -v "$tool" >/dev/null || { echo "Missing $tool"; exit 1; }; done',
    "docker compose version",
    "containers=$(docker ps -aq --filter label=com.docker.compose.project=shed-tool)",
    "volumes=$(docker volume ls -q --filter name=^shed-tool_data$)",
    'if [ -n "$containers$volumes" ] || [ -e shed-tool ] || [ -L shed-tool ]; then echo "Existing installation. Use the upgrade guide."; exit 1; fi',
    'if curl --silent --max-time 3 --output /dev/null http://127.0.0.1:4320/; then echo "Port 4320 is already serving HTTP."; exit 1; fi',
    "git clone --branch " + tag + " " + repository + " shed-tool",
    "cd shed-tool",
    'printf "COMPOSE_PROJECT_NAME=shed-tool\\nSHED_VERSION=%s\\n" "' +
      release +
      '" > .env',
    "install -d -m 700 .shed-sync/docker",
    "openssl rand -hex 32 > .shed-sync/docker/owner.tmp",
    "chmod 444 .shed-sync/docker/owner.tmp",
    "mv .shed-sync/docker/owner.tmp .shed-sync/docker/owner",
    ...start,
    ")",
  ];
  return { tag, release, compose: commands.join("\n") };
}
