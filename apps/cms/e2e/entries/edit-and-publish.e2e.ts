import { expect, test } from 'playwright/test';
import { QA_CONTENT_EDITOR } from '~/components/content-editor/contentEditor.config';
import { QA_ENTRY_SIDEBAR } from '~/components/entry-sidebar/entrySidebar.config';
import { QA_RICH_TEXT_EDITOR } from '~/components/rich-text-editor/richTextEditor.config';
import { contentTypeId, openPage, unique } from '../support/helpers';

test('creates an entry with rich text, saves it and publishes it', async ({
  page,
}) => {
  const title = unique('Edit and publish');
  const titleInput = page.getByTestId(QA_CONTENT_EDITOR.INPUT('title'));
  const body = page.getByTestId(QA_RICH_TEXT_EDITOR.CONTENT);
  const status = page.getByTestId(QA_ENTRY_SIDEBAR.STATUS_BADGE);

  // A toolbar button returns focus to the editor just after the click.
  async function clickToolbar(testId: string) {
    await page.getByTestId(testId).click();
    await expect(body.locator('[contenteditable]')).toBeFocused();
  }

  async function expectContent() {
    await expect(titleInput).toHaveValue(title);
    await expect(body.locator('h2')).toHaveText('A heading');
    await expect(body.locator('strong')).toHaveText('Bold');
    await expect(body.locator('p').first()).toHaveText('Bold and plain');
    await expect(body.locator('ul > li')).toHaveText(['One', 'Two']);
  }

  await openPage(page, `/entries/new:${await contentTypeId(page, 'Article')}`);
  await titleInput.fill(title);

  await clickToolbar(QA_RICH_TEXT_EDITOR.HEADING_2_BTN);
  await page.keyboard.type('A heading');
  await page.keyboard.press('Enter');
  await clickToolbar(QA_RICH_TEXT_EDITOR.BOLD_BTN);
  await page.keyboard.type('Bold');
  await clickToolbar(QA_RICH_TEXT_EDITOR.BOLD_BTN);
  await page.keyboard.type(' and plain');
  await page.keyboard.press('Enter');
  await clickToolbar(QA_RICH_TEXT_EDITOR.BULLET_LIST_BTN);
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Two');
  await expectContent();

  await page.getByTestId(QA_ENTRY_SIDEBAR.SAVE_BTN).click();
  await expect(page).toHaveURL(/\/entries\/[0-9a-f-]{36}$/);
  await expect(status).toHaveText(/draft/i);
  await openPage(page, page.url());
  await expectContent();

  await page.getByTestId(QA_ENTRY_SIDEBAR.PUBLISH_BTN).click();
  await expect(status).toHaveText(/published/i);
  await openPage(page, page.url());
  await expect(status).toHaveText(/published/i);
  await expectContent();
});
