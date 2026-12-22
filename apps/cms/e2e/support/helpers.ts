import { randomUUID } from 'node:crypto';
import { expect, type Page } from 'playwright/test';
import { QA_LOGIN_PAGE } from '~/pages/loginPage.config';

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Use docker/browser-test.sh`);
  return value;
}

/**
 * Opens a page and waits until it can be used. Before Vue takes over, clicks do
 * nothing and forms submit natively. The app is ready once the requests for its
 * scripts have finished.
 */
export async function openPage(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'networkidle' });
}

export async function signIn(page: Page) {
  await openPage(page, '/login');
  await page.getByTestId(QA_LOGIN_PAGE.EMAIL).fill(env('BROWSER_TEST_EMAIL'));
  await page
    .getByTestId(QA_LOGIN_PAGE.PASSWORD)
    .fill(env('BROWSER_TEST_PASSWORD'));
  await page.getByTestId(QA_LOGIN_PAGE.SUBMIT).click();
  await expect(page).toHaveURL('/');
}

/** A value no other test or run uses. */
export function unique(prefix: string): string {
  return `${prefix} ${randomUUID().slice(0, 8)}`;
}

export async function contentTypeId(
  page: Page,
  identifier: string
): Promise<string> {
  const response = await page.request.get('/api/content-types?perPage=200');
  expect(response.ok()).toBe(true);
  const { items } = (await response.json()) as {
    items: { id: string; identifier: string }[];
  };
  const match = items.find((item) => item.identifier === identifier);
  if (!match) throw new Error(`No ${identifier} content type`);
  return match.id;
}

/** Creates an entry through the API, for tests that only need it to exist. */
export async function createEntry(
  page: Page,
  identifier: string,
  data: Record<string, unknown>,
  status: 'DRAFT' | 'PUBLISHED' = 'DRAFT'
): Promise<string> {
  const response = await page.request.post('/api/entries', {
    data: {
      contentTypeId: await contentTypeId(page, identifier),
      data,
      status,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** Search is updated in the background, so wait until it finds the entry. */
export async function waitUntilSearchable(
  page: Page,
  title: string,
  entryId: string
) {
  await expect
    .poll(
      async () => {
        const response = await page.request.get('/api/search', {
          params: { q: title },
        });
        return response.text();
      },
      { message: `search to find "${title}"`, timeout: 30_000 }
    )
    .toContain(entryId);
}
