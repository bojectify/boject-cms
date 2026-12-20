import { expect, type Page } from 'playwright/test';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Use docker/browser-test.sh`);
  return value;
}

export async function signIn(page: Page) {
  // Before Vue takes over the page, the form would submit natively. The app
  // is ready once the requests for its scripts have finished.
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Email').fill(env('BROWSER_TEST_EMAIL'));
  await page.getByLabel('Password').fill(env('BROWSER_TEST_PASSWORD'));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');
}
