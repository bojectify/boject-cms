import { test } from 'playwright/test';
import { signIn } from './helpers';
import { SIGNED_IN_STATE } from './signedInState';

test('sign in', async ({ page }) => {
  await signIn(page);
  await page.context().storageState({ path: SIGNED_IN_STATE });
});
