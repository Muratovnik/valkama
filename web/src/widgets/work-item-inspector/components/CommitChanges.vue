<script setup lang="ts">
/** Opening the commit reads its files. Only selecting a file reads its immutable patch. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDocumentLinks } from '@/entities/project-document/documentLinks.ts'
import ReviewPatchLines from '@/entities/work-item/components/ReviewPatchLines.vue'
import { readFileIds, toggleReadFile } from '@/entities/work-item/utils/fileReview.ts'

import { fetchCommitFiles, fetchCommitPatch } from '@/shared/api/api.ts'
import type { CommitFiles, CommitPatch } from '@/shared/api/api.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { opensInPlace } from '@/shared/lib/linkPress.ts'
import { documentParts } from '@/shared/lib/textReferences.ts'
import type { DocumentReference } from '@/shared/lib/textReferences.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ hash: string; item: WorkItem; repository: string; space?: string }>()
const { t } = useI18n()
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
  if (!file && listing.value) return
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

onMounted(() => void read())

const documentLink = useDocumentLinks(() => ({ project: props.repository, exact: true }))
const workingFile = computed(() => {
  if (!selected.value || !change.value) return null
  const reference: DocumentReference = {
    kind: 'document',
    strength: 'strong',
    value: selected.value,
  }
  const parts = documentParts(reference)
  if (parts.paths.length !== 1 || parts.paths[0] !== selected.value || parts.suffix) return null
  const link = documentLink(reference)
  return link && !link.busy && !link.copies ? link : null
})
const workingFileLabel = computed(
  () => `${t('commits.openWorkingFile')} · ${workingFile.value?.title ?? ''}`,
)
const reviewSpace = computed(() =>
  props.item.state?.category === 'review' && !change.value?.truncated ? props.space : undefined,
)

function openWorkingFile() {
  workingFile.value?.open()
}

function openWorkingDocument(event: MouseEvent) {
  const file = workingFile.value
  if (!file?.href || !opensInPlace(event)) return
  event.preventDefault()
  file.open()
}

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
    <h3 class="files-heading">{{ t('commits.files') }}</h3>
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
          <ScreenLink
            v-if="workingFile?.href"
            :href="workingFile.href"
            @click="openWorkingDocument"
            @auxclick="openWorkingDocument"
          >
            {{ t('commits.openWorkingFile') }}
          </ScreenLink>
          <VButton
            v-else-if="workingFile"
            size="inline"
            variant="text"
            :aria-label="workingFileLabel"
            @click="openWorkingFile"
            >{{ t('commits.openWorkingFile') }}</VButton
          >
          <p
            v-if="change.binary"
            class="hint"
          >
            {{ t('commits.binary') }}
          </p>
          <ReviewPatchLines
            v-else
            :key="`${hash}:${file}`"
            :space="reviewSpace"
            :item-id="item.work_item_id"
            :project="repository"
            :commit="hash"
            :base="listing.base"
            :path="file"
            :patch="change.patch"
          />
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
  </div>
</template>

<style scoped>
.changes {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.files-heading {
  margin: 0;
  font: var(--font-control);
}

.files {
  width: 100%;
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

.file-toggle {
  justify-content: flex-start;
  width: 100%;
  max-width: 100%;
  color: var(--color-accent);
  font-family: var(--font-family-mono);

  &[aria-expanded='true'] {
    color: var(--color-text);
    background: var(--color-surface-active);
  }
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
</style>
