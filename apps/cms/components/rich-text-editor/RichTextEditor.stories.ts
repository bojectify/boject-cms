import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import RichTextEditor from './RichTextEditor.vue';
import { QA_RICH_TEXT_EDITOR } from './richTextEditor.config';

// Story fixtures use real UUIDs because parseFieldOptions validates via zod
const CT_AUTHOR_UUID = '11111111-1111-4111-8111-111111111111';

const meta: Meta<typeof RichTextEditor> = {
  title: 'Components/RichTextEditor',
  component: RichTextEditor,
  tags: ['autodocs'],
};
export default meta;

type Story = StoryObj<typeof RichTextEditor>;

const sampleDoc = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 1 },
      content: [{ type: 'text', text: 'Heading level 1' }],
    },
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Heading level 2' }],
    },
    {
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: 'Heading level 3' }],
    },
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Suspendisse fermentum, justo ac molestie pulvinar.',
        },
      ],
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'A paragraph with an ' },
        {
          type: 'externalLink',
          attrs: { href: 'https://example.com' },
        },
        { type: 'text', text: ' and a ' },
        {
          type: 'cmsLink',
          attrs: {
            contentTypeId: CT_AUTHOR_UUID,
            entryId: 'a1',
            contentTypeIdentifier: 'Author',
          },
        },
        { type: 'text', text: '.' },
      ],
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'And here is an embed: ' },
        {
          type: 'cmsEmbed',
          attrs: {
            contentTypeId: CT_AUTHOR_UUID,
            entryId: 'a1',
            contentTypeIdentifier: 'Author',
          },
        },
        { type: 'text', text: '.' },
      ],
    },
    {
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Bullet item one' }],
            },
          ],
        },
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Bullet item two' }],
            },
          ],
        },
      ],
    },
    {
      type: 'orderedList',
      content: [
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Numbered item one' }],
            },
          ],
        },
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Numbered item two' }],
            },
          ],
        },
      ],
    },
    {
      type: 'blockquote',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'A blockquote line — used for callouts and pull quotes.',
            },
          ],
        },
      ],
    },
    {
      type: 'codeBlock',
      content: [{ type: 'text', text: 'const x = 1;\nconsole.log(x);' }],
    },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Player' }],
                },
              ],
            },
            {
              type: 'tableHeader',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Position' }],
                },
              ],
            },
            {
              type: 'tableHeader',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Caps' }],
                },
              ],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Ada' }] },
              ],
            },
            {
              type: 'tableCell',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Fly-half' }],
                },
              ],
            },
            {
              type: 'tableCell',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: '12' }] },
              ],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Grace' }],
                },
              ],
            },
            {
              type: 'tableCell',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Hooker' }],
                },
              ],
            },
            {
              type: 'tableCell',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: '30' }] },
              ],
            },
          ],
        },
      ],
    },
  ],
};

export const AllStyledNodes: Story = {
  args: {
    modelValue: sampleDoc,
    targetContentTypeIds: [CT_AUTHOR_UUID],
    linkTargetContentTypeIds: [CT_AUTHOR_UUID],
  },
};

// Verifies the full Storybook plumbing end-to-end: MSW fixtures resolve the
// chip's referenced entry, the auto-imported `useRelationResolver` composable
// fetches it, and clicking the rendered chip opens the entry picker modal
// (which itself uses `useAuthedFetch` + `$fetch` shims).
export const ChipClickEdit: Story = {
  args: {
    modelValue: sampleDoc,
    targetContentTypeIds: [CT_AUTHOR_UUID],
    linkTargetContentTypeIds: [CT_AUTHOR_UUID],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const chip = await canvas.findByText(
      'Ada Lovelace',
      {
        selector: '.rich-text-editor__chip--link .rich-text-editor__chip-label',
      },
      { timeout: 5000 }
    );
    await userEvent.click(chip);

    // The modal renders via Teleport, so query the document body, not the canvas.
    const body = within(document.body);
    await waitFor(
      () => expect(body.getByText(/edit link/i)).toBeInTheDocument(),
      { timeout: 5000 }
    );
  },
};

export const ToolbarButtonsAreLabelled: Story = {
  args: {
    modelValue: null,
    targetContentTypeIds: [CT_AUTHOR_UUID],
    linkTargetContentTypeIds: [CT_AUTHOR_UUID],
  },
  play: async ({ canvasElement }) => {
    const buttons = await within(canvasElement).findAllByRole('button');
    await expect(buttons).toHaveLength(13);
    for (const button of buttons) {
      await expect(button).toHaveAccessibleName();
    }
  },
};

/**
 * Formatting buttons say whether they're on, to screen readers and by more
 * than their colour (#625). Buttons that insert something have no such state.
 */
export const ToolbarButtonsShowActiveFormatting: Story = {
  args: { modelValue: null, targetContentTypeIds: [CT_AUTHOR_UUID] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggles = [
      QA_RICH_TEXT_EDITOR.BOLD_BTN,
      QA_RICH_TEXT_EDITOR.ITALIC_BTN,
      QA_RICH_TEXT_EDITOR.HEADING_1_BTN,
      QA_RICH_TEXT_EDITOR.HEADING_2_BTN,
      QA_RICH_TEXT_EDITOR.HEADING_3_BTN,
      QA_RICH_TEXT_EDITOR.BULLET_LIST_BTN,
      QA_RICH_TEXT_EDITOR.NUMBERED_LIST_BTN,
      QA_RICH_TEXT_EDITOR.QUOTE_BTN,
      QA_RICH_TEXT_EDITOR.CODE_BLOCK_BTN,
    ];
    await canvas.findByTestId(QA_RICH_TEXT_EDITOR.BOLD_BTN);
    for (const id of toggles) {
      const button = canvas.getByTestId(id);
      const background = () => getComputedStyle(button).backgroundColor;
      await expect(button).toHaveAttribute('aria-pressed', 'false');
      const off = background();

      await userEvent.click(button);
      await waitFor(() =>
        expect(button).toHaveAttribute('aria-pressed', 'true')
      );
      await userEvent.unhover(button);
      await waitFor(() => expect(background()).not.toBe(off));

      await userEvent.click(button);
      await waitFor(() =>
        expect(button).toHaveAttribute('aria-pressed', 'false')
      );
    }
    await expect(
      canvas.getByTestId(QA_RICH_TEXT_EDITOR.EMBED_BTN)
    ).not.toHaveAttribute('aria-pressed');
  },
};

/** Inserts a 3 x 3 table with the toolbar button and returns it. */
async function insertTable(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.click(
    await canvas.findByTestId(QA_RICH_TEXT_EDITOR.TABLE_BTN)
  );
  const content = canvas.getByTestId(QA_RICH_TEXT_EDITOR.CONTENT);
  await waitFor(() => expect(content.querySelector('table')).not.toBeNull());
  return content.querySelector('table') as HTMLTableElement;
}

const isTransparent = (colour: string) =>
  colour === 'transparent' || colour === 'rgba(0, 0, 0, 0)';

/** Every cell can be told apart from its neighbours, and so can the header (#626). */
export const TableCellsAreVisible: Story = {
  args: { modelValue: null },
  play: async ({ canvasElement }) => {
    const table = await insertTable(canvasElement);
    const cells = [...table.querySelectorAll<HTMLElement>('th, td')];
    await expect(cells).toHaveLength(9);
    for (const cell of cells) {
      const style = getComputedStyle(cell);
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        await expect(style[`border${side}Style`]).not.toBe('none');
        await expect(parseFloat(style[`border${side}Width`])).toBeGreaterThan(
          0
        );
      }
      await expect(parseFloat(style.paddingLeft)).toBeGreaterThan(0);
    }
    const header = getComputedStyle(table.querySelector('th') as HTMLElement);
    const body = getComputedStyle(table.querySelector('td') as HTMLElement);
    await expect(isTransparent(header.backgroundColor)).toBe(false);
    await expect(header.backgroundColor).not.toBe(body.backgroundColor);
  },
};

/** Selecting across cells shows which cells are selected. */
export const SelectedCellsAreHighlighted: Story = {
  args: { modelValue: null },
  play: async ({ canvasElement }) => {
    const table = await insertTable(canvasElement);
    await userEvent.click(table.querySelector('td') as HTMLElement);
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}');
    await waitFor(() =>
      expect(table.querySelectorAll('td.selectedCell')).toHaveLength(2)
    );
    const selected = table.querySelector('td.selectedCell') as HTMLElement;
    const unselected = table.querySelector(
      'tr:last-child td:last-child'
    ) as HTMLElement;
    await expect(getComputedStyle(selected).backgroundColor).not.toBe(
      getComputedStyle(unselected).backgroundColor
    );
  },
};

const wideRow = (type: 'tableHeader' | 'tableCell', text: string) => ({
  type: 'tableRow',
  content: Array.from({ length: 12 }, (_, i) => ({
    type,
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: `${text} ${i + 1}` }],
      },
    ],
  })),
});

/** A table wider than the editor scrolls inside it. */
export const WideTablesScroll: Story = {
  args: {
    modelValue: {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            wideRow('tableHeader', 'Column'),
            wideRow('tableCell', 'Value'),
          ],
        },
      ],
    },
  },
  decorators: [
    () => ({ template: '<div style="width: 480px"><story /></div>' }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const content = await canvas.findByTestId(QA_RICH_TEXT_EDITOR.CONTENT);
    await waitFor(() => expect(content.querySelector('table')).not.toBeNull());
    const wrapper = (content.querySelector('table') as HTMLElement)
      .parentElement as HTMLElement;
    await expect(wrapper.scrollWidth).toBeGreaterThan(wrapper.clientWidth);
    wrapper.scrollLeft = 100;
    await expect(wrapper.scrollLeft).toBeGreaterThan(0);
    const root = canvas.getByTestId(QA_RICH_TEXT_EDITOR.COMPONENT);
    await expect(root.getBoundingClientRect().width).toBeLessThanOrEqual(480);
  },
};

/** Pointing at a column's edge shows the handle for resizing it. */
export const ColumnResizeHandleIsVisible: Story = {
  args: { modelValue: null },
  play: async ({ canvasElement }) => {
    const table = await insertTable(canvasElement);
    const cell = table.querySelector('td') as HTMLElement;
    const rect = cell.getBoundingClientRect();
    cell.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        clientX: rect.right - 2,
        clientY: rect.top + rect.height / 2,
      })
    );
    await waitFor(() =>
      expect(table.querySelector('.column-resize-handle')).not.toBeNull()
    );
    const handle = table.querySelector('.column-resize-handle') as HTMLElement;
    await expect(isTransparent(getComputedStyle(handle).backgroundColor)).toBe(
      false
    );
    await expect(handle.getBoundingClientRect().height).toBeGreaterThan(0);
  },
};

const TABLE_BUTTONS = [
  QA_RICH_TEXT_EDITOR.ADD_ROW_BEFORE_BTN,
  QA_RICH_TEXT_EDITOR.ADD_ROW_AFTER_BTN,
  QA_RICH_TEXT_EDITOR.ADD_COLUMN_BEFORE_BTN,
  QA_RICH_TEXT_EDITOR.ADD_COLUMN_AFTER_BTN,
  QA_RICH_TEXT_EDITOR.DELETE_ROW_BTN,
  QA_RICH_TEXT_EDITOR.DELETE_COLUMN_BTN,
  QA_RICH_TEXT_EDITOR.TOGGLE_HEADER_ROW_BTN,
  QA_RICH_TEXT_EDITOR.DELETE_TABLE_BTN,
];

const paragraph = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

/**
 * Puts the cursor in an element's text. A simulated click doesn't move it:
 * the editor follows the browser's selection, which only a real click sets.
 */
function placeCursorIn(element: HTMLElement) {
  (element.closest('[contenteditable]') as HTMLElement).focus();
  window.getSelection()?.collapse(element.firstChild, 1);
}

/**
 * The table buttons show only while the cursor is in a table. The editor
 * starts with the cursor at the top, so the paragraph comes first.
 */
export const TableToolbarAppearsInTables: Story = {
  args: {
    modelValue: {
      type: 'doc',
      content: [
        paragraph('Before the table'),
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [paragraph('In the table')] },
              ],
            },
          ],
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const content = await canvas.findByTestId(QA_RICH_TEXT_EDITOR.CONTENT);
    await expect(
      canvas.queryByTestId(QA_RICH_TEXT_EDITOR.TABLE_TOOLBAR)
    ).toBeNull();

    placeCursorIn(within(content).getByText('In the table'));
    const toolbar = await canvas.findByTestId(
      QA_RICH_TEXT_EDITOR.TABLE_TOOLBAR
    );
    await expect(toolbar).toHaveAccessibleName('Table');
    for (const id of TABLE_BUTTONS) {
      const button = within(toolbar).getByTestId(id);
      await expect(button).toHaveAccessibleName();
      await expect(button).not.toHaveAttribute('aria-pressed');
    }

    placeCursorIn(within(content).getByText('Before the table'));
    await waitFor(() =>
      expect(canvas.queryByTestId(QA_RICH_TEXT_EDITOR.TABLE_TOOLBAR)).toBeNull()
    );
  },
};

/** Each table button changes the table the cursor is in. */
export const TableToolbarEditsTheTable: Story = {
  args: { modelValue: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const table = await insertTable(canvasElement);
    const rows = () => table.querySelectorAll('tr').length;
    const columns = () =>
      (table.querySelector('tr') as HTMLElement).children.length;
    const click = async (id: string) =>
      userEvent.click(await canvas.findByTestId(id));

    await expect(table.querySelectorAll('tr:first-child th')).toHaveLength(3);
    await click(QA_RICH_TEXT_EDITOR.TOGGLE_HEADER_ROW_BTN);
    await waitFor(() =>
      expect(table.querySelectorAll('tr:first-child th')).toHaveLength(0)
    );

    await click(QA_RICH_TEXT_EDITOR.ADD_ROW_AFTER_BTN);
    await waitFor(() => expect(rows()).toBe(4));
    await click(QA_RICH_TEXT_EDITOR.ADD_ROW_BEFORE_BTN);
    await waitFor(() => expect(rows()).toBe(5));
    await click(QA_RICH_TEXT_EDITOR.ADD_COLUMN_AFTER_BTN);
    await waitFor(() => expect(columns()).toBe(4));
    await click(QA_RICH_TEXT_EDITOR.ADD_COLUMN_BEFORE_BTN);
    await waitFor(() => expect(columns()).toBe(5));
    await click(QA_RICH_TEXT_EDITOR.DELETE_ROW_BTN);
    await waitFor(() => expect(rows()).toBe(4));
    await click(QA_RICH_TEXT_EDITOR.DELETE_COLUMN_BTN);
    await waitFor(() => expect(columns()).toBe(4));

    await click(QA_RICH_TEXT_EDITOR.DELETE_TABLE_BTN);
    const content = canvas.getByTestId(QA_RICH_TEXT_EDITOR.CONTENT);
    await waitFor(() => expect(content.querySelector('table')).toBeNull());
    await waitFor(() =>
      expect(canvas.queryByTestId(QA_RICH_TEXT_EDITOR.TABLE_TOOLBAR)).toBeNull()
    );
  },
};

const singleCellTable = (text: string) => ({
  type: 'table',
  content: [
    {
      type: 'tableRow',
      content: [{ type: 'tableCell', content: [paragraph(text)] }],
    },
  ],
});

/** Deleting a table's only row or only column deletes the table. */
export const DeletingTheLastRowOrColumnDeletesTheTable: Story = {
  args: {
    modelValue: {
      type: 'doc',
      content: [
        paragraph('Before the tables'),
        singleCellTable('Only row'),
        singleCellTable('Only column'),
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const content = await canvas.findByTestId(QA_RICH_TEXT_EDITOR.CONTENT);
    await waitFor(() =>
      expect(content.querySelectorAll('table')).toHaveLength(2)
    );

    placeCursorIn(within(content).getByText('Only row'));
    await userEvent.click(
      await canvas.findByTestId(QA_RICH_TEXT_EDITOR.DELETE_ROW_BTN)
    );
    await waitFor(() =>
      expect(content.querySelectorAll('table')).toHaveLength(1)
    );

    placeCursorIn(within(content).getByText('Only column'));
    await userEvent.click(
      await canvas.findByTestId(QA_RICH_TEXT_EDITOR.DELETE_COLUMN_BTN)
    );
    await waitFor(() =>
      expect(content.querySelectorAll('table')).toHaveLength(0)
    );
  },
};
