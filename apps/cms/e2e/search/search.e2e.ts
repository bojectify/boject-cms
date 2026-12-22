import { expect, test } from 'playwright/test';
import { QA_CONTENT_TABLE } from '~/components/content-table/contentTable.config';
import { QA_FILTER_CHIP } from '~/components/filter-chip/filterChip.config';
import { QA_QUERY_BUILDER } from '~/components/query-builder/queryBuilder.config';
import { QA_QUERY_CHIPS } from '~/components/query-chips/queryChips.config';
import { QA_QUERY_DROPDOWN } from '~/components/query-dropdown/queryDropdown.config';
import { QA_VALUE_EDITOR } from '~/components/value-editor/valueEditor.config';
import {
  createEntry,
  openPage,
  unique,
  waitUntilSearchable,
} from '../support/helpers';

test('filters entries with the search palette', async ({ page }) => {
  const metaTitle = unique('Meta');
  const match = unique('Search match');
  const other = unique('Search other');
  const matchId = await createEntry(page, 'Article', {
    title: match,
    metaTitle,
  });
  const otherId = await createEntry(page, 'Article', {
    title: other,
    metaTitle: unique('Meta'),
  });
  await waitUntilSearchable(page, match, matchId);
  await waitUntilSearchable(page, other, otherId);

  await openPage(page, '/');
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByTestId(QA_QUERY_BUILDER.INPUT);
  const firstOption = page.getByTestId(QA_QUERY_DROPDOWN.OPTION(0));
  await input.fill('Article');
  await expect(firstOption).toContainText('Article');
  await firstOption.click();
  await input.fill('Meta title');
  await expect(firstOption).toContainText('Meta title');
  await firstOption.click();
  await expect(firstOption).toContainText('is');
  await firstOption.click();
  await page.getByTestId(QA_QUERY_BUILDER.VALUE_INPUT).fill(metaTitle);
  await page.getByTestId(QA_VALUE_EDITOR.CONFIRM).click();

  const chipValue = page
    .getByTestId(QA_QUERY_CHIPS.FILTER_CHIP(0))
    .getByTestId(QA_FILTER_CHIP.VALUE_SEGMENT);
  await expect(chipValue).toHaveText(metaTitle);
  await page.getByTestId(QA_QUERY_BUILDER.SUBMIT).click();

  // The palette has closed, so this is the chip above the results.
  await expect(page.getByTestId(QA_QUERY_BUILDER.SUBMIT)).toBeHidden();
  await expect(chipValue).toHaveText(metaTitle);
  const results = page.getByTestId(QA_CONTENT_TABLE.COMPONENT);
  await expect(results).toContainText(match);
  await expect(results).not.toContainText(other);
});
