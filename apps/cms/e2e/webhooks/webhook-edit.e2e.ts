import { randomUUID } from 'node:crypto';
import { expect, test } from 'playwright/test';
import { QA_WEBHOOK_PAGE } from '~/pages/webhooks/webhookPage.config';
import { contentTypeId, env, openPage, unique } from '../support/helpers';

test('saves a new webhook URL and shows a test delivery to it', async ({
  page,
}) => {
  const newUrl = `http://hook.example:8080/${randomUUID()}`;
  const created = await page.request.post('/api/webhooks', {
    data: {
      name: unique('Webhook edit'),
      url: `http://hook.example:8080/${randomUUID()}`,
      events: ['ENTRY_PUBLISHED'],
      // No test publishes one of these, so the only delivery is the test one.
      contentTypeIds: [await contentTypeId(page, 'SiteSettings')],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const url = page.getByTestId(QA_WEBHOOK_PAGE.URL);

  await openPage(page, `/webhooks/${id}`);
  await url.fill(newUrl);
  const saved = page.waitForResponse(
    (response) => response.request().method() === 'PUT'
  );
  await page.getByTestId(QA_WEBHOOK_PAGE.SAVE).click();
  expect((await saved).ok()).toBe(true);
  await openPage(page, `/webhooks/${id}`);
  await expect(url).toHaveValue(newUrl);

  await page.getByTestId(QA_WEBHOOK_PAGE.SEND_TEST).click();
  // The log refreshes itself while a delivery is pending.
  await expect(page.getByTestId(QA_WEBHOOK_PAGE.DELIVERY_STATUS)).toHaveText(
    'SUCCESS',
    { timeout: 20_000 }
  );
  await page.getByTestId(QA_WEBHOOK_PAGE.DELIVERY_TOGGLE).click();
  await expect(
    page.getByTestId(QA_WEBHOOK_PAGE.DELIVERY_DETAILS)
  ).toContainText('This is a test delivery');

  const response = await page.request.get(env('BROWSER_TEST_RECEIVER_URL'));
  const received = (await response.json()) as { path: string }[];
  expect(received.map((d) => d.path)).toContain(new URL(newUrl).pathname);
});
