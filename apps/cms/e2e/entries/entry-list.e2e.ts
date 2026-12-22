import { expect, test } from 'playwright/test';
import { QA_BULK_ACTION_BAR } from '~/components/bulk-action-bar/bulkActionBar.config';
import { QA_CONTENT_EDITOR } from '~/components/content-editor/contentEditor.config';
import { QA_CONTENT_TABLE } from '~/components/content-table/contentTable.config';
import { QA_ENTRY_ACTION_MENU } from '~/components/entry-action-menu/entryActionMenu.config';
import { QA_ENTRY_SIDEBAR } from '~/components/entry-sidebar/entrySidebar.config';
import {
  contentTypeId,
  createEntry,
  openPage,
  unique,
} from '../support/helpers';

test('selects a row without opening it, then opens it with the keyboard', async ({
  page,
}) => {
  const name = unique('Entry list');
  const id = await createEntry(page, 'Category', { name });
  const list = `/content-types/${await contentTypeId(page, 'Category')}/entries`;

  await openPage(page, list);
  const row = page
    .getByTestId(QA_CONTENT_TABLE.COMPONENT)
    .locator('tbody tr')
    .filter({ hasText: name });
  const checkbox = row.getByTestId(QA_CONTENT_TABLE.SELECT_ROW);

  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(page.getByTestId(QA_BULK_ACTION_BAR.COUNT)).toHaveText(
    '1 selected'
  );
  await expect(page).toHaveURL(list);

  // The row comes just before its checkbox in the tab order.
  await page.keyboard.press('Shift+Tab');
  await expect(row).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`/entries/${id}`);
});

test('unpublishes an entry from its action menu', async ({ page }) => {
  const id = await createEntry(
    page,
    'Category',
    { name: unique('Action menu') },
    'PUBLISHED'
  );
  const status = page.getByTestId(QA_ENTRY_SIDEBAR.STATUS_BADGE);
  const unpublish = page.getByTestId(QA_ENTRY_ACTION_MENU.UNPUBLISH);

  await openPage(page, `/entries/${id}`);
  await expect(status).toHaveText(/published/i);
  await page.getByTestId(QA_ENTRY_ACTION_MENU.TRIGGER).click();

  // The first click asks for confirmation and keeps the menu open.
  await unpublish.click();
  await expect(unpublish).toHaveText('Click again to confirm');
  await expect(status).toHaveText(/published/i);
  await unpublish.click();
  await expect(status).toHaveText(/draft/i);

  await openPage(page, page.url());
  await expect(status).toHaveText(/draft/i);
});

test('archives an entry, reopens it and unarchives it', async ({ page }) => {
  const name = unique('Archive');
  const id = await createEntry(page, 'Category', { name }, 'PUBLISHED');
  const status = page.getByTestId(QA_ENTRY_SIDEBAR.STATUS_BADGE);
  const title = page.getByTestId(QA_CONTENT_EDITOR.INPUT('name'));

  await openPage(page, `/entries/${id}`);
  await page.getByTestId(QA_ENTRY_ACTION_MENU.TRIGGER).click();
  await page.getByTestId(QA_ENTRY_ACTION_MENU.ARCHIVE).click();
  await page.getByTestId(QA_ENTRY_ACTION_MENU.ARCHIVE_CONFIRM).click();
  await expect(status).toHaveText('Archived');
  await expect(title).toHaveValue(name);

  await openPage(page, `/entries/${id}`);
  await expect(status).toHaveText('Archived');
  await expect(title).toHaveValue(name);
  await expect(page.getByTestId(QA_ENTRY_SIDEBAR.PUBLISH_BTN)).toHaveCount(0);

  await page.getByTestId(QA_ENTRY_SIDEBAR.UNARCHIVE_BTN).click();
  await expect(status).toHaveText('Draft');
  await expect(title).toHaveValue(name);
  await expect(page.getByTestId(QA_ENTRY_SIDEBAR.PUBLISH_BTN)).toBeVisible();
});
