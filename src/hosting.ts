export const repository = "https://github.com/overiit/shed-tool.git";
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
    'for tool in git curl docker openssl install mktemp ss; do command -v "$tool" >/dev/null || { echo "Missing $tool"; exit 1; }; done',
    "docker compose version",
    "containers=$(docker ps -aq --filter label=com.docker.compose.project=shed-tool)",
    "volumes=$(docker volume ls -q --filter name=^shed-tool_data$)",
    'if [ -n "$containers$volumes" ] || [ -e shed-tool ] || [ -L shed-tool ]; then echo "Existing installation. Use the upgrade guide."; exit 1; fi',
    'listeners=$(ss -H -ltn "sport = :4320")',
    'if [ -n "$listeners" ]; then echo "Port 4320 is in use. See the Docker guide."; exit 1; fi',
    "stage=$(mktemp -d ./shed-setup.XXXXXXXX)",
    "git clone --branch " + tag + " " + repository + ' "$stage"',
    'cd "$stage"',
    'printf "COMPOSE_PROJECT_NAME=shed-tool\\nSHED_VERSION=%s\\n" "' +
      release +
      '" > .env',
    "install -d -m 700 .shed-sync/docker",
    "openssl rand -hex 32 > .shed-sync/docker/owner.tmp",
    "chmod 444 .shed-sync/docker/owner.tmp",
    "mv .shed-sync/docker/owner.tmp .shed-sync/docker/owner",
    "cd ..",
    'mv -nT "$stage" shed-tool',
    'test ! -e "$stage"',
    "cd shed-tool",
    ...start,
    ")",
  ];
  const dockerGuide =
    "https://github.com/overiit/shed-tool/blob/" +
    tag +
    "/docs/docker.md#back-up-and-upgrade";
  return { tag, release, dockerGuide, compose: commands.join("\n") };
}
