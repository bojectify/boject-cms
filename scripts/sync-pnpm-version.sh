#!/bin/sh
# Record the host's global pnpm version as PNPM_VERSION in the repo-root .env,
# which docker compose reads for ${...} interpolation. Runs on the HOST as the
# devcontainer `initializeCommand`, before VS Code's `docker compose up`.
#
# Why: the dev image is tagged `<project>-dev:pnpm-${PNPM_VERSION}` (see
# docker-compose.yml). The pnpm/pnpx host shims export PNPM_VERSION, but VS
# Code's "Reopen in Container" (and a bare `docker compose up` in a terminal)
# don't go through the shim. Without this, they'd use the `latest` image, and
# the next shim call would recreate the container on the host's version,
# disconnecting VS Code. The shim's exported value overrides .env, and both
# hold the same version, so the two never disagree.
#
# Only the PNPM_VERSION line is managed; any other .env lines (e.g. secrets)
# are preserved, and the file is rewritten in place so its mode, owner and
# any symlink survive.
# Never fails the caller: with no usable host pnpm, compose falls back to
# `latest`.

set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"

# From / so no project config can make pnpm switch versions. If the shim is
# first on PATH it falls through to the host pnpm outside a git repo.
VERSION="$(cd / && pnpm --version 2>/dev/null || true)"
case "$VERSION" in
  [0-9]*.[0-9]*.[0-9]*) ;;
  *)
    echo "sync-pnpm-version: no host pnpm found; dev image falls back to pnpm-latest" >&2
    exit 0
    ;;
esac

LINE="PNPM_VERSION=$VERSION"
if [ -f "$ENV_FILE" ] && grep -qx "$LINE" "$ENV_FILE"; then
  exit 0
fi

TMP="$(mktemp "${TMPDIR:-/tmp}/sync-pnpm-version.XXXXXX")"
trap 'rm -f "$TMP"' EXIT
if [ -f "$ENV_FILE" ]; then
  grep -v '^PNPM_VERSION=' "$ENV_FILE" > "$TMP" || true
fi
echo "$LINE" >> "$TMP"
cat "$TMP" > "$ENV_FILE"
echo "sync-pnpm-version: $LINE → .env" >&2
