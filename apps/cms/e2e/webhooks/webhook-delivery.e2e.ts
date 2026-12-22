import { createHmac, randomUUID } from 'node:crypto';
import { expect, test } from 'playwright/test';
import { QA_ENTRY_SIDEBAR } from '~/components/entry-sidebar/entrySidebar.config';
import { QA_WEBHOOK_SECRET_REVEAL } from '~/components/webhook-secret-reveal/webhookSecretReveal.config';
import { QA_NEW_WEBHOOK_PAGE } from '~/pages/webhooks/newWebhookPage.config';
import { createEntry, env, openPage, unique } from '../support/helpers';

type Delivery = {
  path: string;
  headers: Record<string, string>;
  body: string;
};

test('sends a signed request when an entry is published', async ({ page }) => {
  const path = `/${randomUUID()}`;

  await openPage(page, '/webhooks/new');
  await page.getByTestId(QA_NEW_WEBHOOK_PAGE.NAME).fill(unique('Webhook'));
  await page
    .getByTestId(QA_NEW_WEBHOOK_PAGE.URL)
    .fill(`http://hook.example:8080${path}`);
  await page.getByTestId(QA_NEW_WEBHOOK_PAGE.SUBMIT).click();
  const secret = await page
    .getByTestId(QA_WEBHOOK_SECRET_REVEAL.SECRET)
    .innerText();

  const entryId = await createEntry(page, 'Tag', { name: unique('Webhook') });
  await openPage(page, `/entries/${entryId}`);
  await page.getByTestId(QA_ENTRY_SIDEBAR.PUBLISH_BTN).click();
  await expect(page.getByTestId(QA_ENTRY_SIDEBAR.STATUS_BADGE)).toHaveText(
    /published/i
  );

  // Other tests publish entries too, and this webhook gets all of them.
  let delivery: Delivery | undefined;
  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          env('BROWSER_TEST_RECEIVER_URL')
        );
        const received = (await response.json()) as Delivery[];
        delivery = received.find(
          (d) => d.path === path && d.body.includes(entryId)
        );
        return delivery;
      },
      { message: 'the webhook to arrive', timeout: 20_000 }
    )
    .toBeTruthy();
  const { headers, body } = delivery!;
  const signature = createHmac('sha256', secret)
    .update(`${headers['x-boject-timestamp']}.${body}`)
    .digest('hex');
  expect(headers['x-boject-event']).toBe('ENTRY_PUBLISHED');
  expect(headers['x-boject-signature']).toBe(`sha256=${signature}`);
});
