import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { getTestDatabaseUrl } from './test/dbUrl';
import { getTestRedisUrl } from './test/redisUrl';
import { resolveMaxTestWorkers } from './test/workerScope';

// Tests use a separate database so dev data is never touched.
process.env.DATABASE_URL = getTestDatabaseUrl();

// Tests target a separate Meilisearch index (`entries_test`) so a `pnpm test`
// run never clobbers the dev `entries` index on the shared local Meilisearch
// container. resolveEntriesIndex() (server/utils/searchIndex.ts) reads
// MEILI_INDEX; the Nitro dev server booted by integration tests inherits it
// from this process, exactly as it inherits DATABASE_URL above. A host-set
// MEILI_INDEX still wins (parallel runners / dedicated engines).
process.env.MEILI_INDEX = process.env.MEILI_INDEX || 'entries_test';

// Tests target a separate Redis logical DB (DB 1) so a `pnpm test` run never
// clobbers the dev cache on DB 0 of the shared local Redis container. Set
// unconditionally (like DATABASE_URL above — NOT `||`-guarded like MEILI_INDEX):
// a dev's REDIS_URL points at DB 0 (the live dev cache) and the integration
// test FLUSHDB-s its target DB, so honouring a host REDIS_URL here would wipe
// the dev cache and defeat the isolation. Override the test target via
// INTEGRATION_TEST_REDIS_URL (honoured by getTestRedisUrl), exactly like
// INTEGRATION_TEST_DATABASE_URL drives DATABASE_URL above.
process.env.REDIS_URL = getTestRedisUrl();

export default defineConfig({
  resolve: {
    alias: {
      '#prisma': fileURLToPath(
        new URL('./generated/prisma/client', import.meta.url)
      ),
      '#generated': fileURLToPath(new URL('./generated', import.meta.url)),
    },
  },
  test: {
    setupFiles: [
      fileURLToPath(new URL('./vitest.workerSetup.ts', import.meta.url)),
    ],
    coverage: {
      provider: 'v8', // or 'istanbul'
    },
    silent: 'passed-only',
    // reporters: ['verbose'],
    // Using plain vitest config instead of @nuxt/test-utils/config because
    // defineVitestConfig's "nuxt" environment is incompatible with Nuxt 4.3.1
    // (publicAssetsURL build error). Our e2e tests only need the "node"
    // environment since they start a real dev server via setup({ dev: true }).
    //
    // When @nuxt/test-utils is updated for Nuxt 4.3+, switch back to:
    //   import { defineVitestConfig } from '@nuxt/test-utils/config';
    //   export default defineVitestConfig({
    //     test: {
    //       fileParallelism: false,
    //       environmentMatchGlobs: [['server/**/*.test.ts', 'node']],
    //     },
    //   });
    // This will give server tests the "node" env and component/unit tests
    // the "nuxt" env (with auto-imports, Vue runtime, composables, etc.).
    projects: [
      {
        extends: true,
        test: {
          name: 'integration',
          // Per-file DB reset (#406): full list (not just the extra file) so the
          // worker chdir runs regardless of how vitest merges project vs root
          // setupFiles. integrationSetup registers an afterAll that restores
          // boject_test to the seeded baseline after every file, so files run
          // independently (reorder / .skip / .only / --filter safe). Only the
          // integration project gets it — unit + storybook have no DB.
          setupFiles: [
            fileURLToPath(new URL('./vitest.workerSetup.ts', import.meta.url)),
            fileURLToPath(
              new URL('./vitest.integrationSetup.ts', import.meta.url)
            ),
          ],
          // #409: each worker owns an isolated DB / Meili index / Redis logical
          // DB (scoped in vitest.integrationSetup.ts by VITEST_POOL_ID, provisioned
          // in vitest.globalSetup.ts), so files run in parallel. `pool: 'forks'` is
          // REQUIRED, not cosmetic: the per-worker `process.env` mutation only
          // isolates under process-per-worker; the `threads` pool shares
          // `process.env` and would cross-contaminate workers.
          pool: 'forks',
          maxWorkers: resolveMaxTestWorkers(),
          // #409: integration carries a project-specific maxWorkers, so it must
          // run in its own sequence group — Vitest requires every project sharing
          // a `groupOrder` to share `maxWorkers`, else `pnpm test` (all projects
          // at once) throws "different 'maxWorkers' but same 'sequence.groupOrder'".
          // A dedicated group also keeps the 4 heavy Nuxt dev servers from running
          // concurrently with the browser-mode storybook project (VM memory).
          //
          // It must also be the FIRST group. Between groups, Vitest can release a
          // worker id that the next group has already handed out, so two files get
          // the same VITEST_POOL_ID and share a DB and Nuxt buildDir.
          sequence: { groupOrder: 0 },
          include: [
            'server/api/**/*.test.ts',
            'server/middleware/**/*.test.ts',
            // DB-backed parity test for slugify; lives next to slugify.ts but
            // needs a real Postgres connection so it runs in the integration
            // project (and is excluded from the unit project below).
            'utils/slugify.pg-parity.test.ts',
            // Migration tests use raw pg.Client to create ad-hoc DBs and
            // exercise migration.sql against them. Requires a live Postgres.
            'prisma/migrations/**/*.test.ts',
            '**/*.integration.test.ts',
          ],
          globals: true,
          globalSetup: fileURLToPath(
            new URL('./vitest.globalSetup.ts', import.meta.url)
          ),
        },
      },
      {
        extends: true,
        test: {
          name: 'unit',
          include: [
            'composables/**/*.test.ts',
            'scripts/**/*.test.ts',
            'server/utils/**/*.test.ts',
            'test/**/*.test.ts',
            'utils/**/*.test.ts',
            '!**/*.integration.test.ts',
          ],
          exclude: ['utils/slugify.pg-parity.test.ts'],
          globals: true,
          sequence: { groupOrder: 1 }, // after integration, see above
        },
      },
      {
        extends: true,
        plugins: [
          storybookTest({
            configDir: fileURLToPath(new URL('./.storybook', import.meta.url)),
          }),
          // msw-storybook-addon registers `/mockServiceWorker.js`. Vitest 4's
          // browser mode served that path from the msw package, so the
          // gitignored `public/` copy was never needed here; Vitest 5 dropped
          // that, and every story fails to start without it (#661). Serve the
          // installed msw's own worker the same way, so CI and fresh clones need
          // no `msw init` and the worker always matches the msw version.
          {
            name: 'boject:msw-service-worker',
            resolveId(id) {
              if (id === '/mockServiceWorker.js') {
                return this.resolve(
                  'msw/mockServiceWorker.js',
                  fileURLToPath(import.meta.url),
                  { skipSelf: true }
                );
              }
            },
          },
        ],
        optimizeDeps: {
          // Pre-bundle deps the stories pull in transitively (e.g. ofetch via
          // component $fetch) so a cold Vite cache doesn't optimize them
          // mid-run and trigger "[vitest] Vite unexpectedly reloaded a test"
          // — a flakiness source that surfaces in CI (always cold-cache).
          include: ['storybook/test', 'ofetch'],
        },
        test: {
          name: 'storybook',
          sequence: { groupOrder: 1 }, // after integration, see above
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
