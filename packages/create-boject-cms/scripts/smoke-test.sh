#!/usr/bin/env bash
set -euo pipefail

# Smoke-test the create-boject-cms scaffolder output end-to-end:
#   - builds the cms image (unless SMOKE_IMAGE is pre-built) + the CLI dist
#   - scaffolds a fresh project into a temp dir, pinned to the local cms image
#   - checks the GENERATED compose file is safe, then starts it (cms + db +
#     meilisearch + redis)
#   - asserts the cms container boots and answers HTTP (200/302)
#   - runs `boject schema pull` with zero manual steps: the scaffold's generated
#     key (.env.local) was seeded by the CMS from BOJECT_BOOTSTRAP_API_KEY (#510)
#   - checks the extra-key command printed in the generated .env, runs the same
#     command, and checks the key authenticates GET /api/schema/export (#506)
#   - restarts cms and checks there is still exactly one bootstrap key (#510)
#   - builds the GENERATED Dockerfile (`docker build` on the scaffold) and asserts
#     the schema is baked in: content-types/ is owned by cms, BOJECT_SCHEMA_DIR
#     is /app/content-types and the baked schema matches the project's
#   - probes the BUILD CONTEXT (build from stdin against the project dir, so the
#     project's .dockerignore applies): .env, .env.local and sentinels
#     .env.smoke / .env.local.smoke must be absent, content-types/ present. The
#     deploy image can't show this (it only COPYs content-types/), so the probe
#     fails if the .dockerignore stops excluding secrets (#523)
#   - tears everything down on exit
#
# This is the gate the unit/e2e content-assertions can't provide: it proves the
# generated four-service stack actually boots. Mirrors apps/cms/docker/smoke-test.sh.
#
# The scaffolder, the CLI and their npm dependencies run in throwaway containers,
# never directly on this machine, and nothing they generate is run as a command
# (#632). See scripts/lib/sandbox.sh.
#
# Run it outside the dev container, which has no Docker. It works with or
# without one.
#
# Deps (host): Docker (compose v2), pnpm, curl.
# Env: SMOKE_IMAGE (reuse a pre-built cms image, skip the build),
#      SMOKE_PORT (host port, default 4020),
#      HEALTH_WAIT_TRIES (poll iterations ≈ seconds, default 180).

unset CDPATH
ROOT="$(cd "$(dirname "$0")/../../.." && pwd -P)"
LOG_NAME=scaffold-smoke
PROJECT=boject-scaffold-smoke
IMAGE_TAG="${SMOKE_IMAGE:-boject/cms:dev}"
HOST_PORT="${SMOKE_PORT:-4020}"
HEALTH_WAIT_TRIES="${HEALTH_WAIT_TRIES:-180}"
WORK_DIR="$(mktemp -d)"
WORK_DIR="$(cd "$WORK_DIR" && pwd -P)"
# Only SITE_DIR is ever shared with a container.
SITE_DIR="$WORK_DIR/site"
PRIVATE="$WORK_DIR/private"
mkdir "$SITE_DIR" "$PRIVATE"
# shellcheck source=scripts/lib/sandbox.sh
. "$ROOT/scripts/lib/sandbox.sh"

cleanup() {
  say "cleaning up"
  remove_stack || true
  docker rmi -f "$PROJECT-deploy" "$PROJECT-probe" >/dev/null 2>&1 || true
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT
remove_stack

# packages_box <docker run arguments…> -- <command…>
# Runs a built package against the project. It sees the project, the two
# packages and their dependencies, but not the rest of the repo.
packages_box() {
  local args=()
  while [ "$1" != -- ]; do
    args+=("$1")
    shift
  done
  shift
  box "${args[@]}" \
    -v "$ROOT/node_modules:/repo/node_modules:ro" \
    -v "$ROOT/packages/create-boject-cms:/repo/packages/create-boject-cms:ro" \
    -v "$ROOT/packages/boject-cli:/repo/packages/boject-cli:ro" \
    -v "$SITE_DIR:/work/site" \
    "$NODE_IMAGE" "$@"
}

wait_for_cms() {
  wait_for "http://localhost:$HOST_PORT/" "$HEALTH_WAIT_TRIES" && return
  stack ps || true
  stack logs --tail 60 cms || true
  fail "cms did not respond on :$HOST_PORT"
}

if [[ -n "${SMOKE_IMAGE:-}" ]]; then
  say "using pre-built image $IMAGE_TAG (skipping build)"
else
  say "building cms image $IMAGE_TAG"
  (cd "$ROOT" && docker build -f apps/cms/Dockerfile -t "$IMAGE_TAG" .)
fi

say "building create-boject-cms + @boject/cli dist"
(cd "$ROOT" && pnpm --filter create-boject-cms build && pnpm --filter @boject/cli build)

say "scaffolding a project into $SITE_DIR"
packages_box --network none -w /work -- \
  node /repo/packages/create-boject-cms/dist/index.js site --force \
  --starter web-base \
  --image "$IMAGE_TAG" \
  --port "$HOST_PORT"
assert_no_links "$SITE_DIR"

# Build-context probe (#523): the .dockerignore must keep secrets out of the
# context. The scaffold already wrote .env (and maybe .env.local); the sentinels
# add would-be secrets next to them. Building from stdin with the project dir as
# context applies the project's .dockerignore; the RUN fails if anything leaks.
say "probing the docker build context for leaked secrets"
echo "SMOKE_SENTINEL=1" > "$SITE_DIR/.env.smoke"
echo "SMOKE_SENTINEL=1" > "$SITE_DIR/.env.local.smoke"
if ! docker build -q -t "$PROJECT-probe" -f - "$SITE_DIR" >/dev/null 2>"$WORK_DIR/probe.err" <<PROBE
FROM $IMAGE_TAG
COPY . /tmp/ctx
RUN ! test -e /tmp/ctx/.env && ! test -e /tmp/ctx/.env.local && ! test -e /tmp/ctx/.env.smoke && ! test -e /tmp/ctx/.env.local.smoke && test -f /tmp/ctx/content-types/schema.boject.json
PROBE
then
  say "FAIL: a secret reached the docker build context (or content-types/ is missing from it):"
  cat "$WORK_DIR/probe.err"
  exit 1
fi

# Build the generated Dockerfile and check what the deploy image carries.
say "docker build of the generated Dockerfile"
docker build -q -t "$PROJECT-deploy" "$SITE_DIR" >/dev/null
DEPLOY_CHECK=$(sealed_box --entrypoint sh "$PROJECT-deploy" -c '
  echo "owner=$(stat -c %U /app/content-types/schema.boject.json)"
  echo "schemaDir=$BOJECT_SCHEMA_DIR"
  true
')
if ! grep -qx 'owner=cms' <<<"$DEPLOY_CHECK"; then
  say "FAIL: baked schema is not owned by cms:"
  echo "$DEPLOY_CHECK"
  exit 1
fi
if ! grep -qx 'schemaDir=/app/content-types' <<<"$DEPLOY_CHECK"; then
  say "FAIL: BOJECT_SCHEMA_DIR is not /app/content-types:"
  echo "$DEPLOY_CHECK"
  exit 1
fi
sealed_box --entrypoint cat "$PROJECT-deploy" \
  /app/content-types/schema.boject.json > "$WORK_DIR/baked-schema.json"
if ! cmp -s "$WORK_DIR/baked-schema.json" "$SITE_DIR/content-types/schema.boject.json"; then
  fail "baked schema differs from the project's content-types/schema.boject.json"
fi
say "Dockerfile build OK (schema baked, owned by cms; secrets kept out of the context)"

say "checking the generated compose file, then starting it (cms + db + meilisearch + redis)"
start_checked "$SITE_DIR" missing
say "waiting for cms to respond on :$HOST_PORT"
wait_for_cms
say "cms state:"
stack ps

# 1. Zero-step CLI (#510): the scaffold generated a key (non-TTY default) into
#    .env.local and its prefix:hash into .env; the CMS seeded it on boot. The
#    CLI must work with nothing minted, exported or passed — no --url either
#    (#511: .boject.config.json already points at the scaffolded --port). That
#    is localhost, so a small forwarder stands in for the published port.
say "boject schema pull with zero manual steps"
if ! grep -q '^BOJECT_API_KEY=boject_' "$SITE_DIR/.env.local"; then
  fail "scaffold wrote no CLI key to .env.local"
fi
rm -f "$SITE_DIR/content-types/schema.boject.json"
if ! packages_box --network "${PROJECT}_default" -w /work/site -- sh -euc '
  node -e "
    const net = require(\"net\");
    net.createServer((from) => {
      const to = net.connect(3000, \"cms\");
      from.pipe(to).pipe(from);
      for (const s of [from, to]) s.on(\"error\", () => { from.destroy(); to.destroy(); });
    }).listen(Number(process.argv[1]), \"127.0.0.1\", () =>
      require(\"fs\").writeFileSync(\"/tmp/ready\", \"\"));
  " "$1" &
  until [ -e /tmp/ready ]; do sleep 0.1; done
  node /repo/packages/boject-cli/dist/index.js schema pull
' sh "$HOST_PORT"; then
  say "FAIL: schema pull failed with the bootstrap key"
  stack logs cms | grep -i 'seed-api-key\|bootstrap' || true
  exit 1
fi
if [[ ! -s "$SITE_DIR/content-types/schema.boject.json" ]]; then
  fail "schema pull wrote no schema file"
fi
say "CLI works out of the box (bootstrap key seeded from .env)"

# 2. The manual first-key command (#506) still works for extra keys. The line in
#    .env is generated, so it isn't run: check it's the command we expect, then
#    run that command here with the scopes it lists.
say "minting an extra key with the command from .env"
SCOPES=$(sed -nE 's/^#   docker compose exec cms tsx scripts\/manage-api-keys\/index\.ts create cli --scopes ([a-z:,]+)$/\1/p' "$SITE_DIR/.env")
[[ "$SCOPES" =~ ^[a-z:,]+$ ]] ||
  fail "the first-key command is missing from the generated .env, or has changed"
KEY_OUT=$(stack exec -T cms tsx scripts/manage-api-keys/index.ts create cli --scopes "$SCOPES" </dev/null)
RAW_KEY=$(printf '%s\n' "$KEY_OUT" | sed -n 's/^ *Key: *\(boject_[^ ]*\)$/\1/p')
if [[ -z "$RAW_KEY" ]]; then
  say "FAIL: key command printed no key:"
  printf '%s\n' "$KEY_OUT"
  exit 1
fi
export_code=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $RAW_KEY" \
  "http://localhost:$HOST_PORT/api/schema/export")
if [[ "$export_code" != "200" ]]; then
  fail "minted key got HTTP $export_code from /api/schema/export"
fi
say "manual key command works (GET /api/schema/export → 200)"

# 3. Restart idempotency (#510): the bootstrap step must not duplicate the key.
say "restarting cms to check the bootstrap seed is idempotent"
stack restart cms >/dev/null
wait_for_cms
bootstrap_count=$(stack exec -T cms tsx scripts/manage-api-keys/index.ts list | grep -c 'cli (bootstrap)' || true)
if [[ "$bootstrap_count" != "1" ]]; then
  fail "expected exactly 1 'cli (bootstrap)' key after restart, found $bootstrap_count"
fi
say "restart kept exactly one bootstrap key"

say "PASS — stack booted, the CLI works with zero manual steps, the manual key command works, and restarts keep one bootstrap key"
