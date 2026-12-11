<script setup lang="ts">
/**
 * Keep the summary cheap. A reader asks for the file names, then one patch.
 * Changing commits replaces this component together with any outstanding read.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import ReviewPatchLines from '@/entities/work-item/components/ReviewPatchLines.vue'
import { readFileIds, toggleReadFile } from '@/entities/work-item/utils/fileReview.ts'

import { fetchCommitFiles, fetchCommitPatch } from '@/shared/api/api.ts'
import type { CommitFiles, CommitPatch } from '@/shared/api/api.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ hash: string; item: WorkItem; repository: string; space?: string }>()
const { t } = useI18n()
const open = ref(false)
const listing = ref<CommitFiles>()
const selected = ref('')
const change = ref<CommitPatch>()
const failed = ref(false)
const pending = ref(false)
const markFailed = ref(false)
const reviewed = computed(() => readFileIds(props.item, props.space))

function mark(index: number) {
  const group = listing.value
  if (!group?.file_ids || group.files.length !== group.file_ids.length) return
  markFailed.value = !toggleReadFile(
    props.item,
    {
      repository: props.repository,
      hash: props.hash,
      fileId: group.file_ids[index],
      all: group.file_ids,
      partial: group.truncated,
    },
    props.space,
  )
}

const { shown, held } = useLoadingPresence(() => pending.value)
let current: AbortController | undefined
onBeforeUnmount(() => current?.abort())

/** An aborted response can still settle after the next file has been chosen. */
async function read(file = '') {
  current?.abort()
  pending.value = false
  failed.value = false
  markFailed.value = false
  selected.value = file
  change.value = undefined
  if (!open.value || (!file && listing.value)) return
  const next = new AbortController()
  current = next
  const { repository, hash } = props
  pending.value = true
  try {
    if (file) {
      const answer = await fetchCommitPatch(
        { repository, hash, file, item: props.item.work_item_id },
        next.signal,
      )
      if (!next.signal.aborted) change.value = answer
    } else {
      const answer = await fetchCommitFiles(repository, hash, next.signal, props.item.work_item_id)
      if (!next.signal.aborted) listing.value = answer
    }
  } catch {
    if (!next.signal.aborted) failed.value = true
  } finally {
    if (!next.signal.aborted) pending.value = false
  }
}

function toggle() {
  open.value = !open.value
  void read()
}
const actionLabel = computed(() => t(open.value ? 'commits.hideChanges' : 'commits.showChanges'))
const progressLabel = computed(() => (shown.value ? t('platform.states.loading') : ''))
const comparison = computed(() => {
  const revision = props.hash.slice(0, 12)
  const base = listing.value?.base
  return base
    ? t('commits.compared', { base: base.slice(0, 12), revision })
    : t('commits.initial', { revision })
})
const fileSelected = (file: string) => file === selected.value
const chooseFile = (file: string) => read(fileSelected(file) ? '' : file)
function fileReviewed(index: number) {
  const id = listing.value?.file_ids?.[index]
  return Boolean(id && reviewed.value.has(id))
}
const reviewedSuffix = (index: number) => (fileReviewed(index) ? ` · ${t('commits.reviewed')}` : '')
const markLabel = (index: number) =>
  t(fileReviewed(index) ? 'commits.reviewed' : 'commits.markRead')
</script>

<template>
  <div class="changes">
    <VButton
      size="compact"
      :aria-expanded="open"
      @click="toggle"
    >
      {{ actionLabel }}
    </VButton>
    <template v-if="open">
      <p
        role="status"
        class="hint"
      >
        <template v-if="held">{{ progressLabel }}</template>
        <template v-else-if="failed">{{ t('commits.unavailable') }}</template>
        <template v-else-if="listing?.truncated">{{ t('commits.limitedFiles') }}</template>
        <template v-else-if="listing && !listing.files.length">{{ t('commits.empty') }}</template>
      </p>
      <VButton
        v-if="failed && !held"
        size="compact"
        @click="read(selected)"
      >
        {{ t('commits.retry') }}
      </VButton>
      <p
        v-if="listing && (!held || selected)"
        class="hint"
      >
        {{ repository }} ·
        {{ comparison }}
      </p>
      <ul
        v-if="listing?.files.length && (!held || selected)"
        class="files"
      >
        <li
          v-for="(file, index) in listing.files"
          :key="file"
        >
          <VButton
            size="compact"
            class="file-toggle"
            variant="text"
            :aria-expanded="fileSelected(file)"
            @click="chooseFile(file)"
          >
            <span
              class="path"
              dir="auto"
              >{{ file }}{{ reviewedSuffix(index) }}</span
            >
          </VButton>
          <template v-if="selected === file && change && !held">
            <p
              v-if="change.binary"
              class="hint"
            >
              {{ t('commits.binary') }}
            </p>
            <ReviewPatchLines
              v-else-if="space && item.state?.category === 'review' && !change.truncated"
              :key="`${hash}:${file}`"
              :space="space"
              :item-id="item.work_item_id"
              :project="repository"
              :commit="hash"
              :base="listing.base"
              :path="file"
              :patch="change.patch"
            />
            <pre
              v-else
              tabindex="0"
              class="patch"
              :aria-label="file"
              >{{ change.patch }}</pre>
            <p
              v-if="change.truncated"
              class="hint"
            >
              {{ t('commits.limitedPatch') }}
            </p>
            <ToggleChip
              v-if="space && listing.file_ids?.[index] && !change.truncated && !change.binary"
              :pressed="fileReviewed(index)"
              @toggle="mark(index)"
            >
              {{ markLabel(index) }}
            </ToggleChip>
            <p
              v-if="markFailed"
              role="alert"
              class="hint"
            >
              {{ t('commits.markFailed') }}
            </p>
          </template>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.changes {
  display: grid;
  gap: var(--space-1);
  justify-items: start;
  min-width: 0;
}

.files {
  width: 100%;
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

.file-toggle {
  max-width: 100%;
}

.path {
  min-width: 0;
  text-align: start;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.patch {
  max-height: calc(20 * 1lh);
  padding: var(--space-2) var(--space-3);
  margin: 0;
  font: var(--font-code);
  background: var(--color-surface-recess);
  overflow: auto;
  border-radius: var(--radius-control);
}
</style>
