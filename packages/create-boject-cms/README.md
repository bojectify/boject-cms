# create-boject-cms

[![npm](https://img.shields.io/npm/v/create-boject-cms)](https://www.npmjs.com/package/create-boject-cms)
[![License: BUSL-1.1](https://img.shields.io/badge/license-BUSL--1.1-blue.svg)](./LICENSE)

Scaffold a new [boject-cms](https://github.com/bojectify/boject-cms) project — a Docker Compose project pinned to a specific CMS image, with a starter content schema, scaffolded `.env`, and the `.boject.config.json` for the [@boject/cli](https://www.npmjs.com/package/@boject/cli) commands.

## Usage

```bash
pnpm create boject-cms my-site
# or
npx create-boject-cms my-site
```

You'll be prompted to pick a starter:

| Starter      | What it ships                                                |
| ------------ | ------------------------------------------------------------ |
| **web-base** | Image, SiteSettings, Navigation, NavigationItem, Link.       |
| **articles** | Web Base + Author, Page, Article, Tag, Category.             |
| **sport**    | Articles + Team, Club, Season, Competition, Fixture, Player. |
| **rugby**    | Sport + Position, patched Player.                            |
| **none**     | No starter — empty `content-types/schema.boject.json`.       |

Non-interactive use:

```bash
pnpm create boject-cms my-site --starter web-base
pnpm create boject-cms my-site --starter web-base --image ghcr.io/bojectify/boject-cms:1.4.2
pnpm create boject-cms my-site --starter web-base --port 4100   # host port (default 4000)
pnpm create boject-cms my-site --force            # scaffold into a non-empty directory
pnpm create boject-cms my-site --no-api-key       # skip generating a CLI API key (default: generate)
```

The CMS is published on host port **4000** by default. Pass `--port <n>` at
scaffold time (or edit `BOJECT_HOST_PORT` in the generated `.env` afterwards) to
run several projects on one machine, or to avoid a clash with another service.

## What gets scaffolded

```
my-site/
├── .boject.config.json        # @boject/cli config (cms.url + schema.path)
├── .dockerignore              # build context allow-list: only content-types/
├── .env                       # secrets + runtime env vars
├── .gitignore
├── Dockerfile                 # deployable image: pinned CMS + content-types/
├── README.md                  # project-specific quickstart
├── content-types/
│   └── schema.boject.json     # the chosen starter's bundle (edit + commit)
├── docker-compose.yml         # cms + db services, image pinned to a specific tag
├── package.json               # start/stop/logs, plus boject + upgrade scripts
└── starters/
    └── <starter>.boject.json  # the starter bundle (mounted into the container)
```

## First boot

```bash
cd my-site
docker compose up -d
```

The container's entrypoint:

1. Waits for PostgreSQL.
2. Runs Prisma migrations.
3. Seeds an admin user from `BOJECT_ADMIN_EMAIL` + `BOJECT_ADMIN_PASSWORD` (only if the User table is empty).
4. Seeds the CLI API key from `BOJECT_BOOTSTRAP_API_KEY` + `BOJECT_BOOTSTRAP_API_KEY_SCOPES`, if set (only if no key with that hash exists — see [Your CLI API key](#your-cli-api-key)).
5. Imports `BOJECT_INITIAL_STARTER` (`/starters/<starter>.boject.json`) into an empty CMS — schema + entries.
6. Runs the schema-as-code applier against `BOJECT_SCHEMA_DIR` (`/app/content-types`) — converges the schema on every boot.
7. Starts Nuxt.

Once the container is healthy, log in at http://localhost:4000/login. The admin email is `admin@local`; the password lives in `.env` under `BOJECT_ADMIN_PASSWORD`.

## Scaffolded `.env`

| Variable                                 | Purpose                                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                           | PostgreSQL connection string (points at the `db` service).                                                                                                                                       |
| `MEILI_URL`                              | Meilisearch endpoint (points at the `meilisearch` service).                                                                                                                                      |
| `MEILI_MASTER_KEY`                       | 32-byte random Meilisearch master key.                                                                                                                                                           |
| `REDIS_URL`                              | Redis connection string (points at the `redis` service).                                                                                                                                         |
| `NUXT_SESSION_PASSWORD`                  | 32-byte random session encryption key.                                                                                                                                                           |
| `BOJECT_ADMIN_EMAIL`                     | Initial admin (`admin@local`).                                                                                                                                                                   |
| `BOJECT_ADMIN_PASSWORD`                  | 16-byte random initial admin password.                                                                                                                                                           |
| `STORAGE_DRIVER`                         | `local` (default), `s3`, or `r2`.                                                                                                                                                                |
| `BOJECT_HOST_PORT`                       | Host port the CMS is published on (default 4000; Compose maps it to container port 3000).                                                                                                        |
| `BOJECT_SCHEMA_DIR`                      | `/app/content-types` — the entrypoint applies any `*.boject.json` here on every boot.                                                                                                            |
| `BOJECT_INITIAL_STARTER`                 | First-boot starter path (`/starters/<starter>.boject.json`).                                                                                                                                     |
| `BOJECT_BOOTSTRAP_API_KEY`               | Prefix + SHA-256 hash (`boject_xxxx:<hash>`) of the generated CLI key — no secret. The CMS creates the key from it on first boot. Omitted with `--no-api-key`. Remove outside local development. |
| `BOJECT_BOOTSTRAP_API_KEY_SCOPES`        | Scopes for that key (`schema:read,schema:write,content:export,content:import,apikey:read,apikey:write`). Applied only when the key is first created.                                             |
| `BOJECT_GRAPHIQL`                        | `true` — serves GraphiQL at `/api/graphql` in the browser. Queries still need a `content:read` API key. Leave it out on production unless you want the page public.                              |
| `# BOJECT_SCHEMA_READONLY=true`          | Commented. Set on production / staging to disable schema editing in the UI.                                                                                                                      |
| `# BOJECT_ALLOW_DESTRUCTIVE_SCHEMA=true` | Commented. Set on environments where the entrypoint applier should remove types/fields the bundle drops.                                                                                         |
| `# BOJECT_API_KEY=`                      | Commented. Prefer `.env.local` for the [`boject` CLI](https://www.npmjs.com/package/@boject/cli) key (gitignored, not passed to the container). See [Your CLI API key](#your-cli-api-key).       |

## Your CLI API key

The [`boject` CLI](https://www.npmjs.com/package/@boject/cli) authenticates with an API key. By default the scaffolder generates one (`--no-api-key` to skip; the interactive wizard asks, default yes):

- The **raw key** goes to `.env.local` as `BOJECT_API_KEY` (mode `0600`, gitignored, never passed to the CMS container). The CLI loads it automatically.
- `.env` gets only `BOJECT_BOOTSTRAP_API_KEY` (the key's prefix + SHA-256 hash, no secret) and `BOJECT_BOOTSTRAP_API_KEY_SCOPES`. On first boot the CMS creates the key from them, so after `docker compose up -d` the CLI just works: `pnpm boject schema pull`.
- Restarts don't duplicate it, a revoked bootstrap key stays revoked, and after `docker compose down -v` it's recreated so `.env.local` keeps working.
- Scopes apply only when the key is first created: editing `BOJECT_BOOTSTRAP_API_KEY_SCOPES` later has no effect (the CMS logs a warning).
- To rotate (e.g. after a suspected leak): (1) mint the replacement with the `docker compose exec … create` command below — `boject apikey create` can't mint keys with `apikey:write`; (2) put it in `.env.local`; (3) remove `BOJECT_BOOTSTRAP_API_KEY` **and** `BOJECT_BOOTSTRAP_API_KEY_SCOPES` from `.env` (otherwise a later `docker compose down -v` recreates the old key); (4) `pnpm boject apikey revoke <old prefix>`. Remove both variables outside local development too.

The CLI loads `.env.local` and then `.env` from the project root, reading only the variables the CLI uses (`BOJECT_API_KEY`, `BOJECT_CMS_URL` and the `PERF_*` perf settings), so there's nothing to export. A variable already set in your shell wins, `--api-key` (on `perf`) wins over everything, and `BOJECT_NO_DOTENV=1` turns file loading off. The scaffolded `package.json` pins the CLI version in its `boject` script, so run day-to-day commands through the script (`pnpm boject <command>`). Upgrade with `pnpm run upgrade`, which moves the pin along with the image.

The scaffolder detects the package manager that ran it (from `npm_config_user_agent`) and writes the scripts and README commands in its syntax. Anything unrecognised, and yarn 2+, falls back to npm.

| Package manager    | `boject <command>`            | upgrade            |
| ------------------ | ----------------------------- | ------------------ |
| pnpm               | `pnpm boject <command>`       | `pnpm run upgrade` |
| npm (and fallback) | `npm run boject -- <command>` | `npm run upgrade`  |
| yarn 1             | `yarn boject <command>`       | `yarn run upgrade` |
| bun                | `bun run boject <command>`    | `bun run upgrade`  |

The examples below use pnpm.

### More keys, or `--no-api-key`

Mint keys with the key script that ships in the CMS image, once the stack is running:

```bash
docker compose exec cms tsx scripts/manage-api-keys/index.ts create cli --scopes schema:read,schema:write,content:export,content:import,apikey:read,apikey:write
```

The raw key is printed once; save it in `.env.local` as `BOJECT_API_KEY=<key>`. Those scopes cover `boject schema *` (`schema:read` / `schema:write`), `boject entries export` / `import` (`content:export` / `content:import`) and `boject apikey *` (`apikey:read` / `apikey:write`). Use `boject apikey create` to mint narrower keys, e.g. `content:read` for a frontend. There's no admin UI for keys yet (#166).

### Existing projects

Projects scaffolded before this release need nothing: the CMS skips the bootstrap step when `BOJECT_BOOTSTRAP_API_KEY` isn't set. To get a CLI key, use the command above and save it to `.env.local` — don't hand-craft `BOJECT_BOOTSTRAP_API_KEY`. Projects scaffolded before 0.0.2 only ignore `.env`: add `.env.local` to `.gitignore` first (the CLI warns if it loads a `.env.local` that isn't ignored).

## Schema-as-code workflow

After scaffold, your content types live in `content-types/schema.boject.json`. The intended loop:

```bash
# 1. Edit content types in the CMS UI in development.

# 2. Pull the live schema into your project.
pnpm boject schema pull

# 3. Review the diff and commit.
git diff content-types/schema.boject.json
git commit -am "Add 'publishedOn' field to Article"

# 4. Deploy. The container's entrypoint applies the bundle on boot.
git push
```

The scaffolded `README.md` explains this for the project's developers; this file (the scaffolder's own README) covers the meta-tooling.

Destructive changes (removing types or fields) are blocked by default — set `BOJECT_ALLOW_DESTRUCTIVE_SCHEMA=true` in `.env` to allow the entrypoint applier to act on removals.

## Upgrading the CMS image

After scaffolding, the project's `package.json` exposes an `upgrade` script:

```bash
pnpm run upgrade
```

Note the `run`: `pnpm upgrade` and `npm upgrade` are the package managers' own commands (they update dependencies), not this script.

This runs `boject upgrade` (through `pnpm dlx @boject/cli@latest`, so the new CLI does the upgrade), which finds the latest semver tag in the registry, rewrites `docker-compose.yml`, pulls the new image, restarts, and waits for the health endpoint.

```bash
pnpm run upgrade --check       # exit 1 if upgrade available
pnpm run upgrade --to 1.4.2    # specific version
```

pnpm forwards the arguments. npm needs a `--` separator: `npm run upgrade -- --to 1.4.2`.

`upgrade` also checks whether the new version needs infrastructure your project doesn't have yet, and prints what to add. To re-check at any time:

```bash
pnpm boject doctor
```

## See also

- The CMS itself: [`boject-cms`](https://github.com/bojectify/boject-cms)
- The CLI: [`@boject/cli`](https://www.npmjs.com/package/@boject/cli)
- Starter bundles: [`starters/`](https://github.com/bojectify/boject-cms/tree/main/starters)

## License

Source-available under the [Business Source License 1.1](./LICENSE); each published version converts to Apache-2.0 four years after its release. See the [repository README](https://github.com/bojectify/boject-cms#license) for the plain-language summary.
