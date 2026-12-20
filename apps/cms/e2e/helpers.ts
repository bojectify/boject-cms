import { expect, type Page } from 'playwright/test';
import { QA_LOGIN_PAGE } from '~/utils/test-config/loginPage.config';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Use docker/browser-test.sh`);
  return value;
}

export async function signIn(page: Page) {
  // Before Vue takes over the page, the form would submit natively. The app
  // is ready once the requests for its scripts have finished.
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId(QA_LOGIN_PAGE.EMAIL).fill(env('BROWSER_TEST_EMAIL'));
  await page
    .getByTestId(QA_LOGIN_PAGE.PASSWORD)
    .fill(env('BROWSER_TEST_PASSWORD'));
  await page.getByTestId(QA_LOGIN_PAGE.SUBMIT).click();
  await expect(page).toHaveURL('/');
}
