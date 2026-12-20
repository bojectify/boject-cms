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
