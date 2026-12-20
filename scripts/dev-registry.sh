#!/usr/bin/env bash
set -euo pipefail

# Tries out a release on this machine: publishes the CMS image and the npm
# packages to local registries, then creates a project from them (#446, #418).
#
#   bash scripts/dev-registry.sh publish
#   bash scripts/dev-registry.sh scaffold /tmp/my-site
#   bash scripts/dev-registry.sh verify /tmp/my-site --upgrade
#
# Run it outside the dev container. It works with or without one, and needs
# only bash, docker, curl and pnpm.
#
# Code from npm packages, ours included, never runs directly on this machine.
# It runs in short-lived containers that see one folder and have no access to
# Docker. Don't call node, npm or npx here, or run anything they generate. The
# generated compose file is checked before Docker starts it (compose-check.mjs).

unset CDPATH # it makes `cd` print, and go to other folders
SELF="${BASH_SOURCE[0]}"
case "$SELF" in */*) SELF_DIR="${SELF%/*}" ;; *) SELF_DIR=. ;; esac
ROOT="$(cd "$SELF_DIR/.." && pwd -P)"
REGISTRIES="$ROOT/docker-compose.dev.yml"
PACKED="$ROOT/.dev-registry"
IMAGE=localhost:5555/boject/cms
NODE_IMAGE=node:24-slim
COMPOSE_IMAGE=docker:29-cli
PROJECT=boject-dev-loop

say() { printf '[dev-registry] %s\n' "$*"; }

fail() {
  printf '[dev-registry] FAIL: %s\n' "$*" >&2
  exit 1
}

usage() {
  printf '%s\n' \
    'Usage:' \
    '  bash scripts/dev-registry.sh up' \
    '  bash scripts/dev-registry.sh down' \
    '  bash scripts/dev-registry.sh publish' \
    '  bash scripts/dev-registry.sh scaffold <dir> [--starter <name>] [--port <n>]' \
    '  bash scripts/dev-registry.sh verify <dir> [--upgrade]' >&2
  exit 1
}

# Prints the arguments so they can be pasted into a shell.
quoted() {
  local arg out=''
  for arg in "$@"; do
    case "$arg" in
      '' | *[!A-Za-z0-9_./:@=-]*) arg="'${arg//\'/\'\\\'\'}'" ;;
    esac
    out="$out $arg"
  done
  printf '%s' "${out# }"
}

VERSION_RE='^([0-9]+\.[0-9]+\.)([0-9]+)(-rc\.([0-9]+))?$'

version() {
  local v
  v="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$ROOT/package.json")"
  [[ "$v" =~ $VERSION_RE ]] || fail "unexpected version \"$v\" in package.json"
  printf '%s\n' "$v"
}

# A higher version to upgrade to: 0.0.4 -> 0.0.5, 0.0.4-rc.2 -> 0.0.4-rc.3.
next_version() {
  [[ "$1" =~ $VERSION_RE ]] || fail "unexpected version \"$1\""
  local start="${BASH_REMATCH[1]}" patch="${BASH_REMATCH[2]}"
  local rc="${BASH_REMATCH[4]:-}"
  if [ -n "$rc" ]; then
    printf '%s%s-rc.%s\n' "$start" "$patch" "$((10#$rc + 1))"
  else
    printf '%s%s\n' "$start" "$((10#$patch + 1))"
  fi
}

registry_id() {
  local id
  id="$(docker compose -f "$REGISTRIES" ps -q registry)"
  [ -n "$id" ] ||
    fail 'the registries are not running. Run: bash scripts/dev-registry.sh publish'
  printf '%s\n' "$id"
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

assert_mountable() {
  case "$1" in *:*) fail "the folder's path can't contain \":\": $1" ;; esac
}

# node_box <dir> <workdir> <command…>
# Runs a command in a throwaway Node container that can see only <dir>, at
# /work/<its name>. It shares the image registry's network, so localhost:5555
# is the registry there too, and npm installs from the local npm registry.
node_box() {
  local dir="$1" workdir="$2" id
  shift 2
  assert_mountable "$dir"
  id="$(registry_id)"
  local tty=()
  if [ -t 0 ] && [ -t 1 ]; then tty=(-it); fi
  box ${tty[@]+"${tty[@]}"} \
    --network "container:$id" \
    -e npm_config_registry=http://verdaccio:4873/ \
    -e npm_config_update_notifier=false \
    -v "$dir:/work/$(basename "$dir")" \
    -w "$workdir" \
    "$NODE_IMAGE" "$@"
}

wait_for() {
  local url="$1" tries="$2"
  until curl -fsS -o /dev/null --max-time 5 "$url" 2>/dev/null; do
    tries=$((tries - 1))
    [ "$tries" -gt 0 ] || return 1
    sleep 1
  done
}

up() {
  docker compose -f "$REGISTRIES" up -d
  wait_for http://localhost:5555/v2/ 30 ||
    fail 'the image registry did not answer on port 5555'
  wait_for http://localhost:4873/-/ping 30 ||
    fail 'the npm registry did not answer on port 4873'
}

down() { docker compose -f "$REGISTRIES" down; }

publish() {
  local v pkg
  v="$(version)"
  up

  say "packing the npm packages at $v"
  rm -rf "$PACKED"
  mkdir "$PACKED"
  for pkg in create-boject-cms @boject/cli; do
    (
      cd "$ROOT"
      pnpm --filter "$pkg" build
      pnpm --filter "$pkg" pack --pack-destination .dev-registry
    )
  done

  say "building and pushing $IMAGE:$v"
  docker build -f "$ROOT/apps/cms/Dockerfile" -t "$IMAGE:$v" "$ROOT"
  docker push "$IMAGE:$v"

  say 'publishing the npm packages'
  # Replaces this version if it was published before. npm insists on a token,
  # though the registry doesn't check it.
  # shellcheck disable=SC2016 # expanded inside the container
  node_box "$PACKED" "/work/$(basename "$PACKED")" sh -euc '
    echo "//verdaccio:4873/:_authToken=local" > /tmp/.npmrc
    for pkg in create-boject-cms @boject/cli; do
      out="$(npm unpublish "$pkg@$1" --force 2>&1)" || case "$out" in
        *E404*) ;;
        *) echo "$out" >&2; exit 1 ;;
      esac
    done
    npm publish "./create-boject-cms-$1.tgz" --tag latest
    npm publish "./boject-cli-$1.tgz" --tag latest
  ' sh "$v"
  say "OK: published $v"
}

# A real Boject project uses another image.
is_ours() { grep -qsF "image: $IMAGE:" "$1/docker-compose.yml"; }

# Only a project this script made may be overwritten.
assert_ours_or_empty() {
  [ -e "$1" ] || return 0
  [ -d "$1" ] || fail "$1 is not a folder"
  [ -z "$(ls -A "$1")" ] && return 0
  is_ours "$1" || fail "$1 is not empty, and wasn't made by this script"
}

scaffold() {
  local dir='' starter=web-base port='' v
  while [ $# -gt 0 ]; do
    case "$1" in
      --starter | --port)
        [ $# -ge 2 ] || usage
        if [ "$1" = --starter ]; then starter="$2"; else port="$2"; fi
        shift 2
        ;;
      -*) usage ;;
      *)
        [ -z "$dir" ] || usage
        dir="$1"
        shift
        ;;
    esac
  done
  [ -n "$dir" ] || usage
  v="$(version)"
  assert_ours_or_empty "$dir"
  registry_id >/dev/null

  mkdir -p "$dir"
  dir="$(cd "$dir" && pwd -P)"
  local args=(--starter "$starter")
  if [ -n "$port" ]; then args+=(--port "$port"); fi
  node_box "$dir" /work npx --yes "create-boject-cms@$v" "$(basename "$dir")" \
    --force --image "$IMAGE:$v" "${args[@]}"
  say "OK: the project is in $dir (/work/… above is the container's name for it)"
  say "Don't run \`docker compose up\` there: nothing has checked what it would start"
  say "Check it with: bash scripts/dev-registry.sh verify $(quoted "$dir")"
}

# Holds the checked compose file and the cookies. Outside the project, so
# nothing in a container can change them.
PRIVATE=''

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

cleanup() {
  remove_stack || true
  rm -rf "$PRIVATE"
}

# start_checked <dir>
# Checks the project's compose file, then starts the copy that was checked.
#
# Compose itself follows instructions in the file while resolving it, such as
# reading other files and fetching URLs. So that runs in a container too, which
# sees only the project, can't change it, and has no network.
start_checked() {
  local dir="$1" links
  links="$(find "$dir" -type l)"
  [ -z "$links" ] ||
    fail "refusing to start: links can point outside the project: $links"
  sealed_box -v "$dir:$dir:ro" --entrypoint docker "$COMPOSE_IMAGE" \
    compose -p "$PROJECT" --project-directory "$dir" \
    -f "$dir/docker-compose.yml" config --no-env-resolution --format json \
    >"$PRIVATE/compose.json" ||
    fail "refusing to start: Compose could not read $dir/docker-compose.yml"
  sealed_box -i -v "$ROOT/scripts/compose-check.mjs:/compose-check.mjs:ro" \
    "$NODE_IMAGE" node /compose-check.mjs "$dir" "$PROJECT" \
    <"$PRIVATE/compose.json" ||
    fail "refusing to start $dir/docker-compose.yml"
  stack pull
  stack up -d
}

# sealed_box <docker run arguments…>: a throwaway container with no network.
sealed_box() { box --network none "$@"; }

# env_value <dir> <name> <allowed characters>
# Reads a generated .env without running it.
env_value() {
  local value
  value="$(sed -n "s/^$2=//p" "$1/.env" | tail -n 1)"
  [[ "$value" =~ ^[$3]+$ ]] || fail "unexpected $2 in $1/.env"
  printf '%s\n' "$value"
}

# check_site <dir>: it's healthy, the admin can sign in, the starter applied.
check_site() {
  local dir="$1" port email password url cookies="$PRIVATE/cookies"
  port="$(env_value "$dir" BOJECT_HOST_PORT 0-9)"
  email="$(env_value "$dir" BOJECT_ADMIN_EMAIL 'A-Za-z0-9@._+/=-')"
  password="$(env_value "$dir" BOJECT_ADMIN_PASSWORD 'A-Za-z0-9@._+/=-')"
  url="http://localhost:$port"

  if ! wait_for "$url/api/health" 120; then
    stack logs --tail 40 cms >&2 || true
    fail "$url/api/health did not answer"
  fi
  printf '{"email":"%s","password":"%s"}' "$email" "$password" |
    curl -fsS -o /dev/null -c "$cookies" -H 'Content-Type: application/json' \
      --data-binary @- "$url/api/auth/login" ||
    fail "could not sign in at $url"
  if grep -q '^BOJECT_INITIAL_STARTER=' "$dir/.env"; then
    curl -fsS -b "$cookies" "$url/api/content-types" |
      grep '"items":\[{' >/dev/null ||
      fail 'the starter has no content types'
  fi
}

# Moves the project to the next version with the published CLI. `boject
# upgrade` restarts the stack and waits for it, so its container gets a
# stand-in for both; the real restart happens here, after another check.
upgrade() {
  local dir="$1" v="$2" next="$3"
  docker tag "$IMAGE:$v" "$IMAGE:$next"
  docker push "$IMAGE:$next"
  # shellcheck disable=SC2016 # expanded inside the container
  node_box "$dir" "/work/$(basename "$dir")" sh -euc '
    mkdir /tmp/bin
    printf "#!/bin/sh\nexit 0\n" > /tmp/bin/docker
    chmod +x /tmp/bin/docker
    node -e "require(\"http\").createServer((_, res) => res.end()).listen(4999, \"127.0.0.1\")" &
    PATH="/tmp/bin:$PATH" npx --yes "@boject/cli@$1" upgrade --to "$2" --url http://127.0.0.1:4999
  ' sh "$v" "$next"
  uses_version "$dir" "$next" ||
    fail "after the upgrade, $dir/docker-compose.yml does not use $next"
}

uses_version() {
  grep -qE "^ +image: $IMAGE:${2//./\\.}\$" "$1/docker-compose.yml"
}

verify() {
  local dir='' with_upgrade='' v next
  while [ $# -gt 0 ]; do
    case "$1" in
      --upgrade) with_upgrade=1 ;;
      -*) usage ;;
      *)
        [ -z "$dir" ] || usage
        dir="$1"
        ;;
    esac
    shift
  done
  [ -n "$dir" ] || usage
  is_ours "$dir" || fail "$dir has no project made by this script"
  dir="$(cd "$dir" && pwd -P)"
  assert_mountable "$dir"
  registry_id >/dev/null
  v="$(version)"
  next="$(next_version "$v")"
  if [ -n "$with_upgrade" ] && ! uses_version "$dir" "$v"; then
    fail "$dir is not on $v, so there is nothing to upgrade. Delete it and scaffold it again"
  fi

  PRIVATE="$(mktemp -d)"
  trap cleanup EXIT
  remove_stack
  start_checked "$dir"
  check_site "$dir"
  say 'OK: first boot'
  [ -n "$with_upgrade" ] || return 0

  upgrade "$dir" "$v" "$next"
  start_checked "$dir"
  check_site "$dir"
  say 'OK: after upgrade'
}

main() {
  [ $# -gt 0 ] || usage
  if ! command -v docker >/dev/null; then
    printf '%s\n' \
      '[dev-registry] FAIL: Docker was not found, so nothing was done.' \
      '[dev-registry] If you used pnpm, it runs inside the dev container, which has no Docker.' \
      '[dev-registry] Run this without pnpm, in a terminal outside the container:' \
      "[dev-registry]   bash scripts/dev-registry.sh $(quoted "$@")" >&2
    exit 1
  fi
  local command="$1"
  shift
  case "$command" in
    up | down | publish)
      [ $# -eq 0 ] || usage
      "$command"
      ;;
    scaffold) scaffold "$@" ;;
    verify) verify "$@" ;;
    next-version) next_version "${1:-}" ;; # for the tests
    *) usage ;;
  esac
}

# On one line, so editing this file can't affect a run in progress.
main "$@"; exit
