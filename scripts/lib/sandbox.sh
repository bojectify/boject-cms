# Runs npm code, and the projects it generates, without giving it this machine
# (#446, #632). Sourced by scripts/dev-registry.sh and the scaffold smoke test.
#
# The caller sets:
#   ROOT      the repo
#   LOG_NAME  the prefix for messages
#   PROJECT   the Compose project name; anything with that name is removed
#   PRIVATE   a folder for the checked compose file, which no container can see
#
# Don't call node, npm or npx here, or run anything they generate.
# shellcheck shell=bash

unset CDPATH # it makes `cd` print, and go to other folders
NODE_IMAGE=node:24-slim
COMPOSE_IMAGE=docker:29-cli

say() { printf '[%s] %s\n' "$LOG_NAME" "$*"; }

fail() {
  printf '[%s] FAIL: %s\n' "$LOG_NAME" "$*" >&2
  exit 1
}

# box <docker run arguments…>: a throwaway container with no special rights.
box() {
  docker run --rm --init \
    --user "$(id -u):$(id -g)" \
    --cap-drop ALL \
    --security-opt no-new-privileges \
    -e HOME=/tmp \
    "$@"
}

# sealed_box <docker run arguments…>: a throwaway container with no network.
sealed_box() { box --network none "$@"; }

assert_mountable() {
  case "$1" in *:*) fail "the folder's path can't contain \":\": $1" ;; esac
}

wait_for() {
  local url="$1" tries="$2"
  until curl -fsS -o /dev/null --max-time 5 "$url" 2>/dev/null; do
    tries=$((tries - 1))
    [ "$tries" -gt 0 ] || return 1
    sleep 1
  done
}

# stack <command…>
# Compose for the scaffolded project, using only the checked copy. Almost no
# environment is passed on, and the project's own .env isn't read.
stack() {
  local vars=(PATH="$PATH" HOME="$HOME") name
  for name in DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG; do
    if [ -n "${!name:-}" ]; then vars+=("$name=${!name}"); fi
  done
  env -i "${vars[@]}" docker compose -p "$PROJECT" \
    --project-directory "$PRIVATE" --env-file /dev/null \
    -f "$PRIVATE/compose.json" "$@"
}

# Finds what to remove by Docker's own labels, so it works after a failed run
# and never reads a generated file.
remove_stack() {
  local filter="label=com.docker.compose.project=$PROJECT" id
  for id in $(docker ps -aq --filter "$filter"); do
    docker rm -f -v "$id" >/dev/null
  done
  for id in $(docker network ls -q --filter "$filter"); do
    docker network rm "$id" >/dev/null
  done
  for id in $(docker volume ls -q --filter "$filter"); do
    docker volume rm "$id" >/dev/null
  done
}

# assert_no_links <dir>
# Call this before writing to a folder that a container could write to, or
# deleting from it: a link there could lead to any file on this machine.
assert_no_links() {
  local links
  links="$(find "$1" -type l)"
  [ -z "$links" ] ||
    fail "refusing to go on: links can point outside the project: $links"
}

# start_checked <dir> <always|missing>: when to pull the images.
# Checks the project's compose file, then starts the copy that was checked.
#
# Compose itself follows instructions in the file while resolving it, such as
# reading other files and fetching URLs. So that runs in a container too, which
# sees only the project, can't change it, and has no network.
start_checked() {
  local dir="$1"
  assert_no_links "$dir"
  sealed_box -v "$dir:$dir:ro" --entrypoint docker "$COMPOSE_IMAGE" \
    compose -p "$PROJECT" --project-directory "$dir" \
    -f "$dir/docker-compose.yml" config --no-env-resolution --format json \
    >"$PRIVATE/compose.json" ||
    fail "refusing to start: Compose could not read $dir/docker-compose.yml"
  sealed_box -i -v "$ROOT/scripts/compose-check.mjs:/compose-check.mjs:ro" \
    "$NODE_IMAGE" node /compose-check.mjs "$dir" "$PROJECT" \
    <"$PRIVATE/compose.json" ||
    fail "refusing to start $dir/docker-compose.yml"
  stack up -d --pull "$2"
}
