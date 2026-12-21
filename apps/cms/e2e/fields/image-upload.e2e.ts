import { expect, test } from 'playwright/test';
import { QA_CONTENT_EDITOR } from '~/components/content-editor/contentEditor.config';
import { QA_ENTRY_SIDEBAR } from '~/components/entry-sidebar/entrySidebar.config';
import { QA_IMAGE_FIELD } from '~/components/image-field/imageField.config';
import { contentTypeId, openPage, unique } from '../support/helpers';

test('uploads an image and loads a resized version', async ({ page }) => {
  const preview = page.getByTestId(QA_IMAGE_FIELD.PREVIEW);

  async function expectResized() {
    await expect(preview).toBeVisible();
    // The upload is 1280 x 720, and the preview asks for a width of 400.
    await expect
      .poll(() =>
        preview.evaluate((img: HTMLImageElement) => [
          img.naturalWidth,
          img.naturalHeight,
        ])
      )
      .toEqual([400, 225]);
  }

  await openPage(page, `/entries/new:${await contentTypeId(page, 'Image')}`);
  // A screenshot is a handy real image.
  const buffer = await page.screenshot();

  await page
    .getByTestId(QA_CONTENT_EDITOR.INPUT('name'))
    .fill(unique('Image upload'));
  await page
    .getByTestId(QA_IMAGE_FIELD.INPUT)
    .setInputFiles({ name: 'upload.png', mimeType: 'image/png', buffer });
  await expect(page.getByTestId(QA_IMAGE_FIELD.COMPONENT)).toContainText(
    '1280 × 720'
  );
  await expectResized();

  await page.getByTestId(QA_ENTRY_SIDEBAR.SAVE_BTN).click();
  await expect(page).toHaveURL(/\/entries\/[0-9a-f-]{36}$/);
  await openPage(page, page.url());
  await expectResized();
});
