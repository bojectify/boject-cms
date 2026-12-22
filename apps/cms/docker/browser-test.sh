#!/usr/bin/env bash
set -euo pipefail

# Browser tests against the built CMS image (#603).
#
# Starts the image with its own Postgres, Redis and Meilisearch and the
# `articles` starter, then runs the Playwright tests in apps/cms/e2e.
#
#   bash apps/cms/docker/browser-test.sh                  # build the image first
#   BROWSER_TEST_IMAGE=boject/cms:dev bash …/browser-test.sh   # reuse an image
#
# Extra arguments go to `playwright test`, so a folder name runs one area:
#
#   bash apps/cms/docker/browser-test.sh webhooks/
#
# The production session cookie is `Secure`, which browsers accept over plain
# HTTP only on `localhost`. Locally the browser runs in the dev image, sharing
# the app container's network, so the app is `localhost` there too. In CI it
# runs on the runner, against the published port.
#
# Webhooks go to a small receiver at `hook.example`. The CMS refuses private
# addresses, so the network uses a range reserved for documentation (RFC 5737),
# which counts as public.

# `pnpm test:e2e` runs this inside the dev container, which has no Docker.
if ! command -v docker >/dev/null; then
  echo "[browser-test] FAIL: no tests were run." >&2
  echo "[browser-test] pnpm runs inside the dev container, which has no Docker." >&2
  echo "[browser-test] Run this without pnpm, in a terminal outside the container:" >&2
  echo "[browser-test]   bash apps/cms/docker/browser-test.sh" >&2
  exit 1
fi

PREFIX="boject-cms-browser"
NETWORK_NAME="$PREFIX-net"
RECEIVER_IP=203.0.113.100
APP_NAME="$PREFIX-app"
IMAGE_TAG="${BROWSER_TEST_IMAGE:-boject/cms:dev}"
HOST_PORT="${BROWSER_TEST_PORT:-4030}"
HEALTH_WAIT_TRIES="${HEALTH_WAIT_TRIES:-180}"
REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$REPO_ROOT"

log() { echo "[browser-test] $*"; }

cleanup() {
  status=$?
  if [[ $status -ne 0 ]]; then
    log "last lines of the app log:"
    docker logs "$APP_NAME" 2>&1 | tail -40 || true
  fi
  log "cleaning up"
  docker rm -f "$APP_NAME" "$PREFIX-pg" "$PREFIX-redis" "$PREFIX-meili" \
    "$PREFIX-receiver" >/dev/null 2>&1 || true
  docker network rm "$NETWORK_NAME" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

if [[ -z "${BROWSER_TEST_IMAGE:-}" ]]; then
  log "building image"
  docker build -f apps/cms/Dockerfile -t "$IMAGE_TAG" .
fi

ADMIN_EMAIL="admin@browser.test"
ADMIN_PASSWORD="$(openssl rand -hex 16)"
MEILI_KEY="$(openssl rand -hex 16)"
API_KEY="boject_$(openssl rand -hex 32)"
API_KEY_HASH="$(printf '%s' "$API_KEY" | openssl dgst -sha256 | sed 's/^.* //')"

log "starting postgres, redis, meilisearch and a webhook receiver"
docker network create --subnet 203.0.113.0/24 "$NETWORK_NAME" >/dev/null
docker run -d --name "$PREFIX-pg" --network "$NETWORK_NAME" \
  -e POSTGRES_USER=boject -e POSTGRES_PASSWORD=boject -e POSTGRES_DB=boject \
  postgres:17 >/dev/null
docker run -d --name "$PREFIX-redis" --network "$NETWORK_NAME" \
  redis:7.4-alpine redis-server --save "" --appendonly no >/dev/null
docker run -d --name "$PREFIX-meili" --network "$NETWORK_NAME" \
  -e MEILI_MASTER_KEY="$MEILI_KEY" getmeili/meilisearch:v1.45.2 >/dev/null

docker run -d --name "$PREFIX-receiver" --network "$NETWORK_NAME" \
  --ip "$RECEIVER_IP" --network-alias hook.example \
  -v "$REPO_ROOT/apps/cms/e2e/support/webhookReceiver.mjs:/webhookReceiver.mjs:ro" \
  --entrypoint node "$IMAGE_TAG" /webhookReceiver.mjs >/dev/null

log "starting cms"
docker run -d --name "$APP_NAME" --network "$NETWORK_NAME" \
  -e DATABASE_URL="postgresql://boject:boject@$PREFIX-pg:5432/boject" \
  -e REDIS_URL="redis://$PREFIX-redis:6379" \
  -e MEILI_URL="http://$PREFIX-meili:7700" \
  -e MEILI_MASTER_KEY="$MEILI_KEY" \
  -e NUXT_APP_SECRET="$(openssl rand -hex 32)" \
  -e BOJECT_ADMIN_EMAIL="$ADMIN_EMAIL" \
  -e BOJECT_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  -e BOJECT_BOOTSTRAP_API_KEY="${API_KEY:0:11}:$API_KEY_HASH" \
  -e BOJECT_BOOTSTRAP_API_KEY_SCOPES=content:read \
  -e BOJECT_INITIAL_STARTER=/starters/articles.boject.json \
  -e BOJECT_GRAPHIQL=true \
  -v "$REPO_ROOT/starters:/starters:ro" \
  -p "127.0.0.1:$HOST_PORT:3000" \
  "$IMAGE_TAG" >/dev/null

log "waiting for cms to respond"
code=000
for _ in $(seq 1 "$HEALTH_WAIT_TRIES"); do
  code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://localhost:$HOST_PORT/api/health" || true)
  [[ "$code" == 200 ]] && break
  sleep 1
done
if [[ "$code" != 200 ]]; then
  log "FAIL: cms did not respond (got $code)"
  exit 1
fi

log "running the tests"
if [[ -n "${CI:-}" ]]; then
  (cd apps/cms && BROWSER_TEST_URL="http://localhost:$HOST_PORT" \
    BROWSER_TEST_EMAIL="$ADMIN_EMAIL" BROWSER_TEST_PASSWORD="$ADMIN_PASSWORD" \
    BROWSER_TEST_API_KEY="$API_KEY" \
    BROWSER_TEST_RECEIVER_URL="http://$RECEIVER_IP:8080" \
    node_modules/.bin/playwright test "$@")
else
  dev="$(docker compose ps -q dev)"
  if [[ -z "$dev" ]]; then
    log "FAIL: the dev container isn't running. Start it with: docker compose up -d dev"
    exit 1
  fi
  docker run --rm --init --network "container:$APP_NAME" --volumes-from "$dev" \
    -w /workspace/apps/cms \
    -e BROWSER_TEST_URL=http://localhost:3000 \
    -e BROWSER_TEST_EMAIL="$ADMIN_EMAIL" -e BROWSER_TEST_PASSWORD="$ADMIN_PASSWORD" \
    -e BROWSER_TEST_API_KEY="$API_KEY" \
    -e BROWSER_TEST_RECEIVER_URL="http://$RECEIVER_IP:8080" \
    "$(docker inspect --format '{{.Config.Image}}' "$dev")" \
    node_modules/.bin/playwright test "$@"
fi
log "PASS"
