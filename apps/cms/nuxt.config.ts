import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Not `__dirname`: this file loads as an ES module, and Prisma's generated
// client sets a global `__dirname` to its own folder. In the Vitest process
// that global would be picked up here and break every path below.
const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineNuxtConfig({
  // Nuxt would otherwise register the test ID configs as layouts and routes.
  ignore: ['**/storage/**', '{layouts,pages}/**/*.config.ts'],
  compatibilityDate: '2024-11-01',

  // #409: isolate the dev build dir per vitest worker so parallel
  // setup({ dev: true }) servers stop colliding on the shared .nuxt/dev.
  // The child `nuxi _dev` inherits VITEST_POOL_ID via ...process.env, so it
  // re-resolves the same worker-scoped path. Non-pooled contexts (main
  // process / globalSetup) keep the default .nuxt (harmless — they boot no
  // dev server).
  ...(process.env.VITEST_POOL_ID
    ? {
        buildDir: resolve(rootDir, `.nuxt-test-${process.env.VITEST_POOL_ID}`),
      }
    : {}),

  devServer: {
    // _PORT is set by @nuxt/test-utils when starting the dev server for tests
    port: Number(process.env._PORT) || 4000,
  },

  components: [{ path: '~/components', pathPrefix: false }],

  modules: ['@nuxt/ui', '@nuxt/fonts', 'nuxt-auth-utils', '@nuxt/eslint'],

  css: ['~/assets/css/main.css'],

  alias: {
    '#prisma': resolve(rootDir, 'generated/prisma/client'),
    '#generated': resolve(rootDir, 'generated'),
  },

  // Values here are fixed when the image is BUILT; only `NUXT_*` env names
  // override them at runtime. Read deployment flags from process.env where
  // they're used instead (BOJECT_SCHEMA_READONLY: utils/schemaReadonly.ts,
  // #527; storage: server/plugins/runtime-storage.ts, #524/#528).
  runtimeConfig: {
    session: {
      cookie: {
        sameSite: 'strict',
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
      },
      // Sessions are sealed with a key derived from NUXT_APP_SECRET. Never set
      // `appSecret` here: it would be baked into the published image. The
      // image's entrypoint checks it, and accepts NUXT_SESSION_PASSWORD too.
    },
  },

  vite: {
    server: {
      // Allow any client dev container to reach this dev server via
      // host.docker.internal. Vite's default allowedHosts guard 403s unknown
      // Host headers otherwise. Dev-server only (no production impact).
      allowedHosts: ['host.docker.internal'],
      // During tests, sequential dev servers fight over the default HMR
      // WebSocket port (24678). Disable HMR entirely — tests don't need it.
      ...(process.env.VITEST ? { hmr: false, ws: false } : {}),
    },

    // Pre-bundle deps Vite would otherwise discover lazily at runtime — each
    // discovery forces a re-optimize + full page reload mid-session. These are
    // the CJS / deep-import deps surfaced across the CMS's heavier routes
    // (rich-text editor, query builder, content table). Keep in sync with what
    // the dev server reports as "New dependencies found".
    // https://vite.dev/guide/dep-pre-bundling.html
    optimizeDeps: {
      include: [
        '@internationalized/date',
        'dayjs',
        'dayjs/plugin/relativeTime',
        'lodash/kebabCase.js',
        'lowlight',
        'vuedraggable',
        'zod',
        '@tiptap/core',
        '@tiptap/vue-3',
        '@tiptap/starter-kit',
        '@tiptap/extension-image',
        '@tiptap/extension-table',
        '@tiptap/extension-table-row',
        '@tiptap/extension-table-cell',
        '@tiptap/extension-table-header',
        '@tiptap/extension-code-block-lowlight',
      ],
    },

    // #409: isolate the Vite dep-optimizer cache per vitest worker too — Vite
    // anchors it to rootDir (not buildDir), so parallel dev servers otherwise
    // race on the shared node_modules/.cache/vite (ENOTEMPTY). Non-pooled
    // contexts keep the default cache dir.
    ...(process.env.VITEST_POOL_ID
      ? {
          cacheDir: `node_modules/.cache/vite-test-${process.env.VITEST_POOL_ID}`,
        }
      : {}),
  },

  nitro: {
    rollupConfig: {
      onwarn(warning, defaultHandler) {
        // graphql-yoga's ESM barrel exports trigger Rollup's unused-import
        // detection — upstream packaging issue, harmless.
        if (
          warning.message?.includes('createYoga') &&
          warning.code === 'UNUSED_EXTERNAL_IMPORT'
        )
          return;

        // nuxt-auth-utils and nitropack have circular imports in their
        // published ESM bundles — upstream issue, nothing we can fix.
        if (
          warning.code === 'CIRCULAR_DEPENDENCY' &&
          warning.message?.includes('node_modules/')
        )
          return;

        defaultHandler(warning);
      },
    },
    externals: {
      inline: ['@prisma/adapter-pg', 'graphql-yoga'],
      external: ['sharp'],
    },
    // No `storage` / `devStorage` here: Nitro evaluates them when the image is
    // BUILT, which baked a URL-less Redis cache and ./storage image paths into
    // the published image (#524, #528). The cache + image mounts are created
    // from the container's env at server start by server/plugins/runtime-storage.ts.
    experimental: { tasks: true },
    scheduledTasks: {
      '0 3 * * *': ['webhooks:cleanup'],
    },
  },
});
