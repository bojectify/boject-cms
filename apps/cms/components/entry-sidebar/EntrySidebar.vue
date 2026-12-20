<script setup lang="ts">
import type { EntrySidebarProps } from './entrySidebar.types';
import { QA_ENTRY_SIDEBAR } from './entrySidebar.config';
import { CONTENT_STATUSES } from '~/utils/contentStatus';

const props = withDefaults(defineProps<EntrySidebarProps>(), {
  testId: QA_ENTRY_SIDEBAR.COMPONENT,
});

const { formatDate } = useContentTable();
const toast = useToast();

const isPublishedClean = computed(
  () => props.status === CONTENT_STATUSES.PUBLISHED && !props.isDirty
);
const isPublishedDirty = computed(
  () => props.status === CONTENT_STATUSES.PUBLISHED && props.isDirty
);
const isChanged = computed(() => props.status === CONTENT_STATUSES.CHANGED);
const isArchived = computed(() => props.status === CONTENT_STATUSES.ARCHIVED);

const primaryLabel = computed(() => {
  if (isChanged.value || isPublishedDirty.value) return 'Publish Changes';
  if (isPublishedClean.value) return 'Published';
  return 'Publish';
});

const primaryDisabled = computed(() => isPublishedClean.value || props.saving);

const secondaryLabel = computed(() => {
  if (isChanged.value) return 'Save Changes';
  return 'Save Draft';
});

const secondaryVisible = computed(
  () => !isPublishedClean.value && !isArchived.value
);

const statusBadgeColor = computed(() => {
  switch (props.status) {
    case CONTENT_STATUSES.DRAFT:
      return 'info' as const;
    case CONTENT_STATUSES.PUBLISHED:
      return 'success' as const;
    case CONTENT_STATUSES.CHANGED:
      return 'warning' as const;
    case CONTENT_STATUSES.ARCHIVED:
      return 'neutral' as const;
    default:
      return 'neutral' as const;
  }
});

const statusBadgeLabel = computed(() => {
  switch (props.status) {
    case CONTENT_STATUSES.DRAFT:
      return 'Draft';
    case CONTENT_STATUSES.PUBLISHED:
      return 'Published';
    case CONTENT_STATUSES.CHANGED:
      return 'Changed';
    case CONTENT_STATUSES.ARCHIVED:
      return 'Archived';
    default:
      return props.status;
  }
});

const showPublishedRow = computed(() => props.publishedAt !== null);
const showInformation = computed(() => !props.isNew && props.entryId !== null);

const formattedEntryId = computed(() => props.entryId ?? '');
const truncatedEntryId = computed(() => {
  const id = formattedEntryId.value;
  if (!id) return '';
  return id.length > 12 ? `${id.slice(0, 8)}-${id.slice(9, 13)}…` : id;
});

async function copyEntryId() {
  if (!props.entryId) return;
  try {
    await navigator.clipboard.writeText(props.entryId);
    toast.add({
      title: 'Copied',
      description: 'Entry ID copied to clipboard.',
      color: 'success',
    });
  } catch {
    toast.add({
      title: 'Copy failed',
      description: 'Clipboard unavailable in this browser.',
      color: 'error',
    });
  }
}
</script>

<template>
  <aside :data-testid="testId" class="flex flex-col gap-6 p-6 bg-muted/60">
    <!-- Actions -->
    <div class="flex flex-col gap-2">
      <div class="flex items-start gap-2">
        <UButton
          v-if="isArchived"
          block
          class="flex-1"
          icon="i-lucide-archive-restore"
          :data-testid="QA_ENTRY_SIDEBAR.UNARCHIVE_BTN"
          @click="onAction?.('unarchive')"
        >
          Unarchive
        </UButton>
        <UButton
          v-else
          block
          class="flex-1"
          :loading="saving && !secondaryVisible"
          :disabled="primaryDisabled"
          icon="i-lucide-send"
          :data-testid="QA_ENTRY_SIDEBAR.PUBLISH_BTN"
          @click="onPublish"
        >
          {{ primaryLabel }}
        </UButton>
        <EntryActionMenu
          v-if="!isNew && entryId"
          :has-published-version="hasPublishedVersion"
          :has-archived-version="hasArchivedVersion"
          @action="(action) => onAction?.(action)"
        />
      </div>
      <UButton
        v-if="secondaryVisible"
        block
        variant="soft"
        :loading="saving"
        :data-testid="QA_ENTRY_SIDEBAR.SAVE_BTN"
        @click="onSaveDraft"
      >
        {{ secondaryLabel }}
      </UButton>
      <p v-if="isArchived" class="text-xs text-muted">
        Unarchive this entry to edit or publish it.
      </p>
    </div>

    <USeparator />

    <!-- Publishing -->
    <div class="flex flex-col gap-3">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-muted">
        Publishing
      </h3>
      <div class="flex items-center justify-between text-sm">
        <span class="text-muted">Status</span>
        <UBadge
          :color="statusBadgeColor"
          variant="subtle"
          :data-testid="QA_ENTRY_SIDEBAR.STATUS_BADGE"
        >
          {{ statusBadgeLabel }}
        </UBadge>
      </div>
      <div
        v-if="showPublishedRow"
        class="flex items-center justify-between text-sm"
      >
        <span class="text-muted">Published</span>
        <span>{{ formatDate(publishedAt as string) }}</span>
      </div>
      <div
        v-if="isDirty"
        class="flex items-center gap-2 text-sm"
        :data-testid="QA_ENTRY_SIDEBAR.UNSAVED_INDICATOR"
      >
        <span
          class="size-1.5 rounded-full bg-amber-500 shrink-0"
          aria-hidden="true"
        />
        <span class="text-amber-700 dark:text-amber-400">Unsaved edits</span>
      </div>
    </div>

    <template v-if="showInformation">
      <USeparator />

      <!-- Information -->
      <div class="flex flex-col gap-3">
        <h3 class="text-xs font-semibold uppercase tracking-wide text-muted">
          Information
        </h3>
        <div class="flex items-center justify-between gap-3 text-sm">
          <span class="text-muted shrink-0">Entry ID</span>
          <div class="flex items-center gap-1 min-w-0">
            <span
              class="font-mono text-xs text-muted truncate"
              :title="formattedEntryId"
            >
              {{ truncatedEntryId }}
            </span>
            <UButton
              variant="ghost"
              size="xs"
              icon="i-lucide-copy"
              :data-testid="QA_ENTRY_SIDEBAR.COPY_ID_BTN"
              aria-label="Copy entry ID"
              @click="copyEntryId"
            />
          </div>
        </div>
        <div class="flex items-center justify-between text-sm">
          <span class="text-muted">Content Type</span>
          <NuxtLink
            :to="`/content-types/${contentTypeId}`"
            class="hover:underline"
          >
            {{ contentTypeName }}
          </NuxtLink>
        </div>
        <div v-if="createdAt" class="flex items-center justify-between text-sm">
          <span class="text-muted">Created</span>
          <span>{{ formatDate(createdAt as string) }}</span>
        </div>
        <div v-if="updatedAt" class="flex items-center justify-between text-sm">
          <span class="text-muted">Updated</span>
          <span>{{ formatDate(updatedAt as string) }}</span>
        </div>
      </div>
    </template>

    <template v-if="isChanged && onDiscardChanges">
      <USeparator />
      <UButton
        block
        variant="ghost"
        color="error"
        :data-testid="QA_ENTRY_SIDEBAR.DISCARD_BTN"
        @click="onDiscardChanges"
      >
        Discard Changes
      </UButton>
    </template>

    <template v-if="onDelete && !isNew && entryId">
      <USeparator color="error" />
      <div class="flex flex-col gap-2">
        <h3
          class="text-xs font-semibold uppercase tracking-wide text-red-700 dark:text-red-400"
        >
          Danger zone
        </h3>
        <p class="text-xs text-muted">Deleting this entry cannot be undone.</p>
        <UButton
          block
          variant="outline"
          color="error"
          icon="i-lucide-trash-2"
          :data-testid="QA_ENTRY_SIDEBAR.DELETE_BTN"
          @click="onDelete"
        >
          Delete Entry
        </UButton>
      </div>
    </template>
  </aside>
</template>
