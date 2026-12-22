import { expect, test, type Locator, type Page } from 'playwright/test';
import { QA_CONTENT_EDITOR } from '~/components/content-editor/contentEditor.config';
import { QA_ENTRY_SIDEBAR } from '~/components/entry-sidebar/entrySidebar.config';
import { QA_RICH_TEXT_EDITOR } from '~/components/rich-text-editor/richTextEditor.config';
import { contentTypeId, openPage, unique } from '../support/helpers';

// Tables in the rich text editor (#626). ProseMirror draws the table, so its
// cells have no test ids: they're found inside the editor's content.

/** Opens a new Article, types a line, then inserts a 3 x 3 table below it. */
async function newTable(page: Page) {
  await openPage(page, `/entries/new:${await contentTypeId(page, 'Article')}`);
  const body = page.getByTestId(QA_RICH_TEXT_EDITOR.CONTENT);
  await body.locator('[contenteditable]').click();
  await page.keyboard.type('Before the table');
  await page.getByTestId(QA_RICH_TEXT_EDITOR.TABLE_BTN).click();
  await expect(body.locator('tr')).toHaveCount(3);
  // The editor is below the fold, and the mouse can only reach what's shown.
  await body.locator('table').scrollIntoViewIfNeeded();
  return body;
}

const toolbar = (page: Page) =>
  page.getByTestId(QA_RICH_TEXT_EDITOR.TABLE_TOOLBAR);

/** Where the cell holding `text` is, as [row, column]. */
function cellWith(body: Locator, text: string) {
  return body.locator('table').evaluate((table, wanted) => {
    const rows = [...table.querySelectorAll('tr')];
    for (const [r, row] of rows.entries()) {
      const c = [...row.children].findIndex(
        (cell) => cell.textContent === wanted
      );
      if (c >= 0) return [r, c];
    }
    return null;
  }, text);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`table cells and the header row are visible in ${scheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const body = await newTable(page);
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(scheme === 'dark');

    const seen = await body.locator('table').evaluate((table) => {
      // The colour behind the table: the nearest ancestor that has one.
      let behind = 'rgba(0, 0, 0, 0)';
      for (let el: Element | null = table; el; el = el.parentElement) {
        const bg = getComputedStyle(el).backgroundColor;
        if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
          behind = bg;
          break;
        }
      }
      const cells = [...table.querySelectorAll('th, td')].map((cell) => {
        const s = getComputedStyle(cell);
        return {
          tag: cell.tagName,
          background: s.backgroundColor,
          borders: (['Top', 'Right', 'Bottom', 'Left'] as const).map(
            (side) => ({
              style: s[`border${side}Style`],
              width: parseFloat(s[`border${side}Width`]),
              colour: s[`border${side}Color`],
            })
          ),
        };
      });
      return { behind, cells };
    });

    expect(seen.cells).toHaveLength(9);
    for (const cell of seen.cells) {
      for (const border of cell.borders) {
        expect(border.style).not.toBe('none');
        expect(border.width).toBeGreaterThan(0);
        expect(border.colour).not.toBe(seen.behind);
      }
    }
    const header = seen.cells.find((cell) => cell.tag === 'TH');
    const plain = seen.cells.find((cell) => cell.tag === 'TD');
    expect(header?.background).not.toBe(seen.behind);
    expect(header?.background).not.toBe(plain?.background);
  });
}

test('the table buttons edit the table the cursor is in', async ({ page }) => {
  const body = await newTable(page);
  const rows = body.locator('tr');
  const columns = rows.first().locator('th, td');
  const click = (testId: string) => page.getByTestId(testId).click();

  // The buttons show only while the cursor is in the table.
  await expect(toolbar(page)).toBeVisible();
  await body.getByText('Before the table').click();
  await expect(toolbar(page)).toBeHidden();

  // Put a marker in the middle cell, then add around it.
  await rows.nth(1).locator('td').nth(1).click();
  await expect(toolbar(page)).toBeVisible();
  await page.keyboard.type('M');
  expect(await cellWith(body, 'M')).toEqual([1, 1]);

  await click(QA_RICH_TEXT_EDITOR.ADD_ROW_BEFORE_BTN);
  await expect(rows).toHaveCount(4);
  expect(await cellWith(body, 'M')).toEqual([2, 1]);

  await click(QA_RICH_TEXT_EDITOR.ADD_ROW_AFTER_BTN);
  await expect(rows).toHaveCount(5);
  expect(await cellWith(body, 'M')).toEqual([2, 1]);
  await expect(rows.nth(3)).toHaveText('');

  await click(QA_RICH_TEXT_EDITOR.ADD_COLUMN_BEFORE_BTN);
  await expect(columns).toHaveCount(4);
  expect(await cellWith(body, 'M')).toEqual([2, 2]);

  await click(QA_RICH_TEXT_EDITOR.ADD_COLUMN_AFTER_BTN);
  await expect(columns).toHaveCount(5);
  expect(await cellWith(body, 'M')).toEqual([2, 2]);

  // The header row turns off and back on.
  await expect(rows.first().locator('th')).toHaveCount(5);
  await click(QA_RICH_TEXT_EDITOR.TOGGLE_HEADER_ROW_BTN);
  await expect(rows.first().locator('th')).toHaveCount(0);
  await click(QA_RICH_TEXT_EDITOR.TOGGLE_HEADER_ROW_BTN);
  await expect(rows.first().locator('th')).toHaveCount(5);

  await click(QA_RICH_TEXT_EDITOR.DELETE_ROW_BTN);
  await expect(rows).toHaveCount(4);
  expect(await cellWith(body, 'M')).toBeNull();

  await click(QA_RICH_TEXT_EDITOR.DELETE_COLUMN_BTN);
  await expect(columns).toHaveCount(4);

  await click(QA_RICH_TEXT_EDITOR.DELETE_TABLE_BTN);
  await expect(body.locator('table')).toHaveCount(0);
  await expect(toolbar(page)).toBeHidden();
  await expect(body).toContainText('Before the table');
});

test('a table wider than the editor scrolls sideways', async ({ page }) => {
  const body = await newTable(page);
  const wrapper = body.locator('.tableWrapper');
  const editor = page.getByTestId(QA_RICH_TEXT_EDITOR.COMPONENT);
  const editorWidth = (await editor.boundingBox())?.width;

  const overflows = () =>
    wrapper.evaluate((el) => el.scrollWidth > el.clientWidth);
  for (let added = 0; added < 20 && !(await overflows()); added++) {
    await page.getByTestId(QA_RICH_TEXT_EDITOR.ADD_COLUMN_AFTER_BTN).click();
  }
  expect(await overflows()).toBe(true);

  const scrolled = await wrapper.evaluate((el) => {
    el.scrollLeft = 100;
    return el.scrollLeft;
  });
  expect(scrolled).toBeGreaterThan(0);
  expect((await editor.boundingBox())?.width).toBe(editorWidth);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth
    )
  ).toBe(true);
});

test('a resized column keeps its width after saving', async ({ page }) => {
  const body = await newTable(page);
  await page
    .getByTestId(QA_CONTENT_EDITOR.INPUT('title'))
    .fill(unique('Table widths'));
  const first = body.locator('th').first();
  const before = await first.boundingBox();
  if (!before) throw new Error('the first column has no size');

  // Drag the first column's right edge 150px to the right.
  const y = before.y + before.height / 2;
  await page.mouse.move(before.x + before.width - 2, y);
  // Drawn down the whole column, so once per row.
  await expect(body.locator('.column-resize-handle').first()).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(before.x + before.width + 148, y, { steps: 10 });
  await page.mouse.up();
  const resized = (await first.boundingBox())?.width ?? 0;
  expect(resized).toBeGreaterThan(before.width + 100);

  await page.getByTestId(QA_ENTRY_SIDEBAR.SAVE_BTN).click();
  await expect(page).toHaveURL(/\/entries\/[0-9a-f-]{36}$/);
  await openPage(page, page.url());
  await expect(body.locator('tr')).toHaveCount(3);
  expect((await first.boundingBox())?.width).toBeCloseTo(resized, 0);
});

test('dragging across cells highlights them', async ({ page }) => {
  const body = await newTable(page);
  const cells = body.locator('td');
  const from = await cells.nth(0).boundingBox();
  const to = await cells.nth(1).boundingBox();
  if (!from || !to) throw new Error('the cells have no size');

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 10,
  });
  await page.mouse.up();

  await expect(body.locator('td.selectedCell')).toHaveCount(2);
  const background = (cell: Locator) =>
    cell.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await background(body.locator('td.selectedCell').first())).not.toBe(
    await background(cells.last())
  );
});
