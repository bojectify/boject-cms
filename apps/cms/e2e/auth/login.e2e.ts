import { expect, test } from 'playwright/test';
import { QA_DEFAULT_LAYOUT } from '~/layouts/default/defaultLayout.config';
import { signIn } from '../support/helpers';

// Start signed out.
test.use({ storageState: { cookies: [], origins: [] } });

test('signs in, stays signed in after a reload, and logs out', async ({
  page,
}) => {
  const allContent = page.getByTestId(QA_DEFAULT_LAYOUT.ALL_CONTENT_LINK);
  const accountMenu = page.getByTestId(QA_DEFAULT_LAYOUT.ACCOUNT_MENU);

  await signIn(page);
  await expect(allContent).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL('/');
  await expect(allContent).toBeVisible();

  // Keyboard and screen reader users need a real, labelled button to log out.
  await expect(accountMenu).toHaveRole('button');
  await expect(accountMenu).toHaveAccessibleName('Account menu');
  await accountMenu.press('Enter');
  await page.getByTestId(QA_DEFAULT_LAYOUT.LOGOUT).click();
  await expect(page).toHaveURL('/login');

  await page.goto('/webhooks');
  await expect(page).toHaveURL('/login');
});
