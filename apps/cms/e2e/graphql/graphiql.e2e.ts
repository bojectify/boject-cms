import { expect, test } from 'playwright/test';
import {
  createEntry,
  env,
  openPage,
  unique,
  waitUntilSearchable,
} from '../support/helpers';

// GraphiQL isn't our page, so there are no test IDs to use here.
test('runs a search in GraphiQL', async ({ page }) => {
  const title = unique('GraphiQL');
  const id = await createEntry(page, 'Article', { title }, 'PUBLISHED');
  await waitUntilSearchable(page, title, id);

  async function fillEditor(name: string, text: string) {
    await page.getByRole('region', { name }).getByRole('textbox').focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.insertText(text);
  }

  await openPage(page, '/api/graphql');
  await fillEditor(
    'Headers',
    JSON.stringify({ Authorization: `Bearer ${env('BROWSER_TEST_API_KEY')}` })
  );
  await page.getByRole('button', { name: 'Variables' }).click();
  await fillEditor('Variables', JSON.stringify({ q: title }));
  await fillEditor(
    'Operation Editor',
    // On one line, because the editor adds closing brackets to new lines.
    'query Search($q: String!) { searchEntries(q: $q, first: 1) { edges { node { entryTitle } } } }'
  );
  await page.getByRole('button', { name: /^Execute query/ }).click();

  const result = page.getByRole('region', { name: 'Result Window' });
  await expect(result).toContainText(`"entryTitle": "${title}"`);
  await expect(result).toContainText('"queryCost"');
});
