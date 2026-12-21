import { expect, test } from 'playwright/test';
import { QA_CONTENT_EDITOR } from '~/components/content-editor/contentEditor.config';
import { QA_ENTRY_PICKER_MODAL } from '~/components/entry-picker-modal/entryPickerModal.config';
import { QA_ENTRY_SIDEBAR } from '~/components/entry-sidebar/entrySidebar.config';
import { QA_RELATION_FIELD } from '~/components/relation-field/relationField.config';
import {
  contentTypeId,
  createEntry,
  openPage,
  unique,
} from '../support/helpers';

test('links an entry chosen in the entry picker', async ({ page }) => {
  const author = unique('Picked author');
  await createEntry(page, 'Author', { name: author });
  await createEntry(page, 'Author', { name: unique('Other author') });
  const field = page.getByTestId(QA_RELATION_FIELD.FIELD('author'));
  const firstOption = page.getByTestId(QA_ENTRY_PICKER_MODAL.OPTION(0));
  const save = page.getByTestId(QA_ENTRY_PICKER_MODAL.SAVE_BTN);

  await openPage(page, `/entries/new:${await contentTypeId(page, 'Article')}`);
  await page
    .getByTestId(QA_CONTENT_EDITOR.INPUT('title'))
    .fill(unique('Entry picker'));
  await field.getByTestId(QA_RELATION_FIELD.ADD_BTN).click();
  await page.getByTestId(QA_ENTRY_PICKER_MODAL.SEARCH).fill(author);
  await expect(firstOption).toContainText(author);
  await expect(page.getByTestId(QA_ENTRY_PICKER_MODAL.OPTION(1))).toBeHidden();
  await expect(save).toBeDisabled();
  await firstOption.click();
  await save.click();
  await expect(save).toBeHidden();
  await expect(field).toContainText(author);

  await page.getByTestId(QA_ENTRY_SIDEBAR.SAVE_BTN).click();
  await expect(page).toHaveURL(/\/entries\/[0-9a-f-]{36}$/);
  await openPage(page, page.url());
  await expect(field).toContainText(author);
});
