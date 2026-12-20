import { defineConfig, devices } from 'playwright/test';

// Browser tests against the built image. Run them with
// apps/cms/docker/browser-test.sh, which starts the app and sets these
// variables.
export default defineConfig({
  testDir: './e2e',
  // Resolves `~/` without Nuxt's generated tsconfig, which CI doesn't have here.
  tsconfig: './e2e/tsconfig.json',
  testMatch: '**/*.e2e.ts',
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
});
