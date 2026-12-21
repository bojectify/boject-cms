import { defineConfig, devices } from 'playwright/test';
import { SIGNED_IN_STATE } from './e2e/support/signedInState';

// Browser tests against the built image. Run them with
// apps/cms/docker/browser-test.sh, which starts the app and sets these
// variables.
export default defineConfig({
  testDir: './e2e',
  // Resolves `~/` without Nuxt's generated tsconfig, which CI doesn't have here.
  tsconfig: './e2e/tsconfig.json',
  outputDir: './test-results',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.BROWSER_TEST_URL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  // Sign in once and share the session: login allows 10 attempts a minute.
  projects: [
    { name: 'setup', testMatch: '**/*.setup.ts' },
    {
      name: 'chromium',
      testMatch: '**/*.e2e.ts',
      dependencies: ['setup'],
      use: { storageState: SIGNED_IN_STATE },
    },
  ],
});
