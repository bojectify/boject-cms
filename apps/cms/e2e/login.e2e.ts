import { expect, test } from 'playwright/test';
import { signIn } from './helpers';

test('signs in, stays signed in after a reload, and logs out', async ({
  page,
}) => {
  await signIn(page);
  await expect(page.getByRole('link', { name: 'All Content' })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: 'All Content' })).toBeVisible();

  await page.getByRole('button', { name: 'Account menu' }).press('Enter');
  await page.getByRole('menuitem', { name: 'Logout' }).click();
  await expect(page).toHaveURL('/login');

  await page.goto('/webhooks');
  await expect(page).toHaveURL('/login');
});
