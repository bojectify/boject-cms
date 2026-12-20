<script setup lang="ts">
import { useEditor, EditorContent } from '@tiptap/vue-3';
import StarterKit from '@tiptap/starter-kit';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import Image from '@tiptap/extension-image';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import { CmsEmbed } from './extensions/CmsEmbed';
import { CmsLink } from './extensions/CmsLink';
import { ExternalLink } from './extensions/ExternalLink';
import type { RichTextEditorProps } from './richTextEditor.types';
import { QA_RICH_TEXT_EDITOR } from './richTextEditor.config';
import { CHIP_EDIT_KEY } from './chipEdit';
import type { ChipEditPayload } from './chipEdit';
import type {
  EntryPickerSelection,
  EntryPickerUpdatePayload,
} from '../entry-picker-modal/entryPickerModal.types';
import type { ExternalLinkSavePayload } from '../external-link-modal/externalLinkModal.types';
import type { LinkOptions } from '../link-options-form/linkOptionsForm.types';

const props = withDefaults(defineProps<RichTextEditorProps>(), {
  testId: QA_RICH_TEXT_EDITOR.COMPONENT,
  targetContentTypeIds: () => [],
  linkTargetContentTypeIds: () => [],
});

const emit = defineEmits<{
  'update:modelValue': [value: unknown];
}>();

const lowlight = createLowlight(common);

const embedsEnabled = computed(
  () => (props.targetContentTypeIds?.length ?? 0) > 0
);

const cmsLinksEnabled = computed(
  () => (props.linkTargetContentTypeIds?.length ?? 0) > 0
);

// Intentionally read once at editor creation; allow-list changes
// mid-session would not hot-reconfigure the editor.
const extensions = computed(() => {
  const base = [
    StarterKit.configure({ codeBlock: false, link: false }),
    // Columns stay at least 5rem wide, so a table with many columns scrolls
    // sideways instead of squashing its text (#626).
    Table.configure({ resizable: true, cellMinWidth: 80 }),
    TableRow,
    TableCell,
    TableHeader,
    ExternalLink,
    Image,
    CodeBlockLowlight.configure({ lowlight }),
  ];
  const withEmbed = embedsEnabled.value ? [...base, CmsEmbed] : base;
  return cmsLinksEnabled.value ? [...withEmbed, CmsLink] : withEmbed;
});

const editor = useEditor({
  extensions: extensions.value,
  content: props.modelValue as Record<string, unknown> | null,
  onUpdate: ({ editor: e }) => {
    emit('update:modelValue', e.getJSON());
  },
});

watch(
  () => props.modelValue,
  (val) => {
    if (!editor.value) return;
    const currentJson = JSON.stringify(editor.value.getJSON());
    const newJson = JSON.stringify(val);
    if (currentJson !== newJson) {
      editor.value.commands.setContent(val as Record<string, unknown> | null);
    }
  }
);

type EntryPickerState = {
  open: boolean;
  mode: 'cmsEmbed' | 'cmsLink';
  selectedEntry: { contentTypeId: string; entryId: string } | null;
  initialOptions: LinkOptions;
  pos: number | null; // null = inserting; non-null = editing existing chip
};

type ExternalLinkState = {
  open: boolean;
  mode: 'insert' | 'edit';
  initialHref: string;
  initialOptions: LinkOptions;
  pos: number | null;
};

const entryPickerState = ref<EntryPickerState>({
  open: false,
  mode: 'cmsEmbed',
  selectedEntry: null,
  initialOptions: { label: '', target: null, rel: null },
  pos: null,
});

const externalLinkState = ref<ExternalLinkState>({
  open: false,
  mode: 'insert',
  initialHref: '',
  initialOptions: { label: '', target: null, rel: null },
  pos: null,
});

function openInsertEmbed() {
  entryPickerState.value = {
    open: true,
    mode: 'cmsEmbed',
    selectedEntry: null,
    initialOptions: { label: '', target: null, rel: null },
    pos: null,
  };
}

function openInsertCmsLink() {
  entryPickerState.value = {
    open: true,
    mode: 'cmsLink',
    selectedEntry: null,
    initialOptions: { label: '', target: null, rel: null },
    pos: null,
  };
}

function openInsertExternalLink() {
  externalLinkState.value = {
    open: true,
    mode: 'insert',
    initialHref: '',
    initialOptions: { label: '', target: null, rel: null },
    pos: null,
  };
}

// `rel` may carry server-injected safety tokens (`noopener noreferrer`)
// alongside the user-toggleable `nofollow`. Parse the token set rather than
// matching the literal string.
function relIncludesNofollow(rel: string | null | undefined): boolean {
  if (typeof rel !== 'string') return false;
  return rel.split(/\s+/).includes('nofollow');
}

function openEditChip(payload: ChipEditPayload) {
  if (payload.kind === 'externalLink') {
    externalLinkState.value = {
      open: true,
      mode: 'edit',
      initialHref: payload.attrs.href,
      initialOptions: {
        label: payload.attrs.label ?? '',
        target: payload.attrs.target ?? null,
        rel: relIncludesNofollow(payload.attrs.rel) ? 'nofollow' : null,
      },
      pos: payload.pos,
    };
    return;
  }
  entryPickerState.value = {
    open: true,
    mode: payload.kind,
    selectedEntry: {
      contentTypeId: payload.attrs.contentTypeId,
      entryId: payload.attrs.entryId,
    },
    initialOptions: {
      label: payload.attrs.label ?? '',
      target: payload.attrs.target ?? null,
      rel: relIncludesNofollow(payload.attrs.rel) ? 'nofollow' : null,
    },
    pos: payload.pos,
  };
}

provide(CHIP_EDIT_KEY, openEditChip);

function handleEntryPickerInsert(data: EntryPickerSelection) {
  // cmsEmbed insert (no link options)
  if (!editor.value) return;
  editor.value
    .chain()
    .focus()
    .insertCmsEmbed({
      contentTypeId: data.contentTypeId,
      entryId: data.entryId,
    })
    .run();
  entryPickerState.value.open = false;
}

function handleEntryPickerSave(data: EntryPickerUpdatePayload) {
  if (!editor.value) return;
  const state = entryPickerState.value;
  const isEdit = state.pos !== null;
  const nodeType = state.mode;
  const attrs: Record<string, unknown> = {
    contentTypeId: data.contentTypeId,
    entryId: data.entryId,
  };
  if (nodeType === 'cmsLink') {
    if (data.label) attrs.label = data.label;
    if (data.target) attrs.target = data.target;
    if (data.rel) attrs.rel = data.rel;
  } else {
    if (data.label) attrs.label = data.label;
  }
  if (isEdit && state.pos !== null) {
    const pos = state.pos;
    editor.value
      .chain()
      .focus()
      .setNodeSelection(pos)
      .deleteSelection()
      .insertContentAt(pos, { type: nodeType, attrs })
      .run();
  } else if (nodeType === 'cmsLink') {
    editor.value
      .chain()
      .focus()
      .insertCmsLink(
        attrs as {
          contentTypeId: string;
          entryId: string;
          label?: string | null;
          target?: '_self' | '_blank' | null;
          rel?: 'nofollow' | null;
        }
      )
      .run();
  } else {
    editor.value
      .chain()
      .focus()
      .insertCmsEmbed(
        attrs as {
          contentTypeId: string;
          entryId: string;
          label?: string | null;
        }
      )
      .run();
  }
  entryPickerState.value.open = false;
}

function handleEntryPickerRemove() {
  if (!editor.value) return;
  const state = entryPickerState.value;
  if (state.pos !== null) {
    editor.value
      .chain()
      .focus()
      .setNodeSelection(state.pos)
      .deleteSelection()
      .run();
  }
  entryPickerState.value.open = false;
}

function handleExternalLinkSave(data: ExternalLinkSavePayload) {
  if (!editor.value) return;
  const state = externalLinkState.value;
  const attrs: Record<string, unknown> = { href: data.href };
  if (data.label) attrs.label = data.label;
  if (data.target) attrs.target = data.target;
  if (data.rel) attrs.rel = data.rel;
  if (state.pos !== null) {
    const pos = state.pos;
    editor.value
      .chain()
      .focus()
      .setNodeSelection(pos)
      .deleteSelection()
      .insertContentAt(pos, { type: 'externalLink', attrs })
      .run();
  } else {
    editor.value
      .chain()
      .focus()
      .insertContent({ type: 'externalLink', attrs })
      .run();
  }
  externalLinkState.value.open = false;
}

function handleExternalLinkRemove() {
  if (!editor.value) return;
  const state = externalLinkState.value;
  if (state.pos !== null) {
    editor.value
      .chain()
      .focus()
      .setNodeSelection(state.pos)
      .deleteSelection()
      .run();
  }
  externalLinkState.value.open = false;
}

/** Toolbar buttons that turn formatting on and off at the cursor. */
const formatButtons = computed(() => {
  const e = editor.value;
  if (!e) return [];
  return [
    {
      label: 'Bold',
      icon: 'i-lucide-bold',
      testId: QA_RICH_TEXT_EDITOR.BOLD_BTN,
      active: e.isActive('bold'),
      toggle: () => e.chain().focus().toggleBold().run(),
    },
    {
      label: 'Italic',
      icon: 'i-lucide-italic',
      testId: QA_RICH_TEXT_EDITOR.ITALIC_BTN,
      active: e.isActive('italic'),
      toggle: () => e.chain().focus().toggleItalic().run(),
    },
    {
      label: 'Heading 1',
      icon: 'i-lucide-heading-1',
      testId: QA_RICH_TEXT_EDITOR.HEADING_1_BTN,
      active: e.isActive('heading', { level: 1 }),
      toggle: () => e.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      label: 'Heading 2',
      icon: 'i-lucide-heading-2',
      testId: QA_RICH_TEXT_EDITOR.HEADING_2_BTN,
      active: e.isActive('heading', { level: 2 }),
      toggle: () => e.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      label: 'Heading 3',
      icon: 'i-lucide-heading-3',
      testId: QA_RICH_TEXT_EDITOR.HEADING_3_BTN,
      active: e.isActive('heading', { level: 3 }),
      toggle: () => e.chain().focus().toggleHeading({ level: 3 }).run(),
    },
    {
      label: 'Bullet list',
      icon: 'i-lucide-list',
      testId: QA_RICH_TEXT_EDITOR.BULLET_LIST_BTN,
      active: e.isActive('bulletList'),
      toggle: () => e.chain().focus().toggleBulletList().run(),
    },
    {
      label: 'Numbered list',
      icon: 'i-lucide-list-ordered',
      testId: QA_RICH_TEXT_EDITOR.NUMBERED_LIST_BTN,
      active: e.isActive('orderedList'),
      toggle: () => e.chain().focus().toggleOrderedList().run(),
    },
    {
      label: 'Quote',
      icon: 'i-lucide-quote',
      testId: QA_RICH_TEXT_EDITOR.QUOTE_BTN,
      active: e.isActive('blockquote'),
      toggle: () => e.chain().focus().toggleBlockquote().run(),
    },
    {
      label: 'Code block',
      icon: 'i-lucide-code',
      testId: QA_RICH_TEXT_EDITOR.CODE_BLOCK_BTN,
      active: e.isActive('codeBlock'),
      toggle: () => e.chain().focus().toggleCodeBlock().run(),
    },
  ];
});

/**
 * Buttons that change the table the cursor is in, shown only while it is in
 * one (#626). Labelled with text, because table icons are hard to tell apart.
 */
const tableButtons = computed(() => {
  const e = editor.value;
  if (!e?.isActive('table')) return [];
  return [
    {
      label: 'Row above',
      icon: 'i-lucide-rows-2-plus-top',
      testId: QA_RICH_TEXT_EDITOR.ADD_ROW_BEFORE_BTN,
      run: () => e.chain().focus().addRowBefore().run(),
    },
    {
      label: 'Row below',
      icon: 'i-lucide-rows-2-plus-bottom',
      testId: QA_RICH_TEXT_EDITOR.ADD_ROW_AFTER_BTN,
      run: () => e.chain().focus().addRowAfter().run(),
    },
    {
      label: 'Column left',
      icon: 'i-lucide-columns-2-plus-left',
      testId: QA_RICH_TEXT_EDITOR.ADD_COLUMN_BEFORE_BTN,
      run: () => e.chain().focus().addColumnBefore().run(),
    },
    {
      label: 'Column right',
      icon: 'i-lucide-columns-2-plus-right',
      testId: QA_RICH_TEXT_EDITOR.ADD_COLUMN_AFTER_BTN,
      run: () => e.chain().focus().addColumnAfter().run(),
    },
    {
      label: 'Delete row',
      icon: 'i-lucide-rows-2',
      testId: QA_RICH_TEXT_EDITOR.DELETE_ROW_BTN,
      // Refused for a table's only row, so delete the table instead.
      run: () =>
        e.chain().focus().deleteRow().run() ||
        e.chain().focus().deleteTable().run(),
    },
    {
      label: 'Delete column',
      icon: 'i-lucide-columns-2',
      testId: QA_RICH_TEXT_EDITOR.DELETE_COLUMN_BTN,
      run: () =>
        e.chain().focus().deleteColumn().run() ||
        e.chain().focus().deleteTable().run(),
    },
    {
      label: 'Header row',
      icon: 'i-lucide-table-properties',
      testId: QA_RICH_TEXT_EDITOR.TOGGLE_HEADER_ROW_BTN,
      run: () => e.chain().focus().toggleHeaderRow().run(),
    },
    {
      label: 'Delete table',
      icon: 'i-lucide-trash-2',
      testId: QA_RICH_TEXT_EDITOR.DELETE_TABLE_BTN,
      run: () => e.chain().focus().deleteTable().run(),
    },
  ];
});

onBeforeUnmount(() => {
  editor.value?.destroy();
});
</script>

<template>
  <div
    class="border border-default rounded-lg overflow-hidden"
    :data-testid="testId"
  >
    <div
      v-if="editor"
      class="flex flex-wrap gap-1 p-2 border-b border-default bg-muted"
    >
      <UButton
        v-for="button in formatButtons"
        :key="button.label"
        size="xs"
        :icon="button.icon"
        :aria-label="button.label"
        :aria-pressed="button.active"
        :variant="button.active ? 'soft' : 'ghost'"
        :color="button.active ? 'primary' : 'neutral'"
        :data-testid="button.testId"
        @click="button.toggle"
      />
      <UButton
        variant="ghost"
        size="xs"
        icon="i-lucide-table"
        aria-label="Insert table"
        color="neutral"
        :data-testid="QA_RICH_TEXT_EDITOR.TABLE_BTN"
        @click="
          editor
            .chain()
            .focus()
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .run()
        "
      />
      <UButton
        variant="ghost"
        size="xs"
        icon="i-lucide-link"
        aria-label="Insert external link"
        color="neutral"
        @click="openInsertExternalLink"
      />
      <UButton
        v-if="embedsEnabled"
        variant="ghost"
        size="xs"
        icon="i-lucide-at-sign"
        color="neutral"
        :data-testid="QA_RICH_TEXT_EDITOR.EMBED_BTN"
        aria-label="Insert inline embed"
        @click="openInsertEmbed"
      />
      <UButton
        v-if="cmsLinksEnabled"
        variant="ghost"
        size="xs"
        icon="i-lucide-link-2"
        color="neutral"
        :data-testid="QA_RICH_TEXT_EDITOR.CMS_LINK_BTN"
        aria-label="Insert entry link"
        @click="openInsertCmsLink"
      />
    </div>

    <div
      v-if="tableButtons.length"
      role="group"
      aria-label="Table"
      class="flex flex-wrap gap-1 px-2 py-1.5 border-b border-default bg-muted"
      :data-testid="QA_RICH_TEXT_EDITOR.TABLE_TOOLBAR"
    >
      <UButton
        v-for="button in tableButtons"
        :key="button.label"
        size="xs"
        variant="ghost"
        color="neutral"
        :icon="button.icon"
        :label="button.label"
        :data-testid="button.testId"
        @click="button.run"
      />
    </div>

    <EditorContent
      :editor="editor"
      class="rich-text-editor__content min-h-[200px]"
      :data-testid="QA_RICH_TEXT_EDITOR.CONTENT"
    />

    <EntryPickerModal
      v-if="entryPickerState.open"
      :open="entryPickerState.open"
      :target-content-type-ids="
        entryPickerState.mode === 'cmsEmbed'
          ? targetContentTypeIds
          : linkTargetContentTypeIds
      "
      :mode="entryPickerState.mode"
      :selected-entry="entryPickerState.selectedEntry"
      :initial-options="entryPickerState.initialOptions"
      @select="handleEntryPickerInsert"
      @update="handleEntryPickerSave"
      @remove="handleEntryPickerRemove"
      @close="entryPickerState.open = false"
    />

    <ExternalLinkModal
      v-if="externalLinkState.open"
      :open="externalLinkState.open"
      :mode="externalLinkState.mode"
      :initial-href="externalLinkState.initialHref"
      :initial-options="externalLinkState.initialOptions"
      @save="handleExternalLinkSave"
      @remove="handleExternalLinkRemove"
      @close="externalLinkState.open = false"
    />
  </div>
</template>

<!--
  Hand-rolled editor typography. We deliberately don't use Tailwind's `prose`
  classes — `@tailwindcss/typography` is not installed, and re-adding it
  cascades aggressive defaults onto custom marks (cmsLink, cmsEmbed) and
  toolbar chrome. Keep these rules anchored on `.rich-text-editor__content`.
-->
<style scoped>
@reference '~/assets/css/main.css';

.rich-text-editor__content :deep(h1) {
  @apply text-3xl font-bold mt-6 mb-2;
}
.rich-text-editor__content :deep(h2) {
  @apply text-2xl font-semibold mt-5 mb-2;
}
.rich-text-editor__content :deep(h3) {
  @apply text-xl font-semibold mt-4 mb-2;
}
.rich-text-editor__content :deep(p) {
  @apply my-2;
}
.rich-text-editor__content :deep(ul) {
  @apply list-disc pl-6 my-2;
}
.rich-text-editor__content :deep(ol) {
  @apply list-decimal pl-6 my-2;
}
.rich-text-editor__content :deep(blockquote) {
  @apply border-l-4 border-accented pl-4 my-2 text-toned italic;
}
.rich-text-editor__content :deep(code) {
  @apply font-mono text-sm bg-elevated px-1 rounded;
}
.rich-text-editor__content :deep(pre) {
  @apply font-mono text-sm bg-elevated p-3 rounded my-2 overflow-x-auto;
}
.rich-text-editor__content :deep(pre code) {
  @apply bg-transparent p-0;
}
.rich-text-editor__content :deep(.tableWrapper) {
  @apply my-3 overflow-x-auto;
}
.rich-text-editor__content :deep(table) {
  @apply w-full table-fixed border-collapse;
}
.rich-text-editor__content :deep(th),
.rich-text-editor__content :deep(td) {
  @apply relative box-border border border-accented px-3 py-2 text-left align-top;
}
.rich-text-editor__content :deep(th) {
  @apply bg-elevated font-semibold;
}
.rich-text-editor__content :deep(:is(th, td) p) {
  @apply my-0;
}
.rich-text-editor__content :deep(.selectedCell) {
  @apply bg-primary/15;
}
.rich-text-editor__content :deep(.column-resize-handle) {
  @apply pointer-events-none absolute top-0 -right-0.5 -bottom-px z-10 w-1 bg-primary;
}
.rich-text-editor__content :deep(.ProseMirror.resize-cursor) {
  cursor: col-resize;
}
.rich-text-editor__content :deep(.rich-text-editor__chip) {
  @apply inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md text-sm cursor-pointer transition-colors align-baseline border bg-elevated border-default;
}
.rich-text-editor__content :deep(.rich-text-editor__chip:hover) {
  @apply bg-accented;
}
.rich-text-editor__content :deep(.rich-text-editor__chip--selected) {
  @apply ring-2 ring-primary ring-offset-1;
}
.rich-text-editor__content :deep(.rich-text-editor__chip-icon) {
  @apply size-3.5 shrink-0;
}
.rich-text-editor__content :deep(.rich-text-editor__chip-label) {
  @apply truncate max-w-xs;
}
.rich-text-editor__content
  :deep(.rich-text-editor__chip--embed .rich-text-editor__chip-icon),
.rich-text-editor__content
  :deep(.rich-text-editor__chip--link .rich-text-editor__chip-icon) {
  @apply text-primary;
}
.rich-text-editor__content
  :deep(.rich-text-editor__chip--external .rich-text-editor__chip-icon) {
  @apply text-amber-600 dark:text-amber-400;
}
.rich-text-editor__content :deep(.ProseMirror) {
  @apply p-4;
  outline: none;
}
.rich-text-editor__content :deep(.ProseMirror:focus-visible) {
  @apply ring-2 ring-primary ring-inset rounded;
}
.rich-text-editor__content :deep(.ProseMirror h1:first-child),
.rich-text-editor__content :deep(.ProseMirror h2:first-child),
.rich-text-editor__content :deep(.ProseMirror h3:first-child),
.rich-text-editor__content :deep(.ProseMirror p:first-child) {
  @apply mt-0;
}
</style>
