import type { Meta, StoryObj } from '@storybook/vue3-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import EntrySidebar from './EntrySidebar.vue';
import { QA_ENTRY_SIDEBAR } from './entrySidebar.config';
import { CONTENT_STATUSES } from '~/utils/contentStatus';

const meta = {
  title: 'Components/EntrySidebar',
  component: EntrySidebar,
  args: {
    status: CONTENT_STATUSES.DRAFT,
    isDirty: false,
    saving: false,
    hasPublishedVersion: false,
    hasArchivedVersion: false,
    isNew: false,
    entryId: '11111111-1111-4111-8111-111111111111',
    contentTypeName: 'Article',
    contentTypeId: '22222222-2222-4222-8222-222222222222',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    publishedAt: null,
    onSaveDraft: fn(),
    onPublish: fn(),
    onAction: fn(),
  },
} satisfies Meta<typeof EntrySidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Draft: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByTestId(QA_ENTRY_SIDEBAR.PUBLISH_BTN)
    ).toBeVisible();
    await expect(canvas.getByTestId(QA_ENTRY_SIDEBAR.SAVE_BTN)).toBeVisible();
    await expect(
      canvas.queryByTestId(QA_ENTRY_SIDEBAR.UNARCHIVE_BTN)
    ).toBeNull();
  },
};

// Saving or publishing an archived entry would leave a second version beside
// the archived one, so unarchiving has to come first.
export const Archived: Story = {
  args: {
    status: CONTENT_STATUSES.ARCHIVED,
    hasArchivedVersion: true,
    isDirty: true,
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByTestId(QA_ENTRY_SIDEBAR.STATUS_BADGE)
    ).toHaveTextContent('Archived');
    await expect(canvas.queryByTestId(QA_ENTRY_SIDEBAR.PUBLISH_BTN)).toBeNull();
    await expect(canvas.queryByTestId(QA_ENTRY_SIDEBAR.SAVE_BTN)).toBeNull();

    const unarchive = canvas.getByTestId(QA_ENTRY_SIDEBAR.UNARCHIVE_BTN);
    await expect(unarchive).toHaveAccessibleName('Unarchive');
    await userEvent.click(unarchive);
    await expect(args.onAction).toHaveBeenCalledWith('unarchive');
  },
};
