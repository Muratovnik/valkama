<script setup lang="ts">
/**
 * The file toolbar stays outside the patch scroller. The arrows move focus and
 * Enter selects a file, so a walk down the list never starts a series of patch reads.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useResizeObserver } from '@vueuse/core'

import { useDocumentLinks } from '@/entities/project-document/documentLinks.ts'
import ReviewPatchLines from '@/entities/work-item/components/ReviewPatchLines.vue'
import { readFileIds, toggleReadFile } from '@/entities/work-item/utils/fileReview.ts'
import type { PatchPlace } from '@/entities/work-item/utils/reviewLines.ts'

import { fetchCommitFiles, fetchCommitPatch } from '@/shared/api/api.ts'
import type { CommitFiles, CommitPatch } from '@/shared/api/api.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { opensInPlace } from '@/shared/lib/linkPress.ts'
import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { NAVIGATION_KEYS } from '@/shared/lib/navigationKeys.ts'
import { documentParts } from '@/shared/lib/textReferences.ts'
import type { DocumentReference } from '@/shared/lib/textReferences.ts'
import LineEnd from '@/shared/ui/LineEnd.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ hash: string; item: WorkItem; repository: string; space?: string }>()
const { t } = useI18n()
const listing = ref<CommitFiles>()
const selected = ref('')
const change = ref<CommitPatch>()
const failed = ref(false)
const pending = ref(false)
const markFailed = ref(false)
const reviewed = computed(() => readFileIds(props.item, props.space))
const places = new Map<string, PatchPlace>()
const selectedPlace = computed(() => places.get(selected.value))
const remember = (path: string, place: PatchPlace) => places.set(path, place)
const selectedIndex = computed(() => listing.value?.files.indexOf(selected.value) ?? -1)
const focused = ref(0)
const tabStop = (index: number) => (index === focused.value ? 0 : -1)
const files = ref<HTMLElement | null>(null)
useResizeObserver(files, () => {
  const active = document.activeElement
  if (active && files.value?.contains(active)) active.scrollIntoView?.({ block: 'nearest' })
})

function step(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const buttons = files.value?.querySelectorAll('button')
  if (!buttons?.length) return
  const at = focused.value
  const destinations: Record<string, number> = {
    [NAVIGATION_KEYS.first]: 0,
    [NAVIGATION_KEYS.last]: buttons.length - 1,
    [NAVIGATION_KEYS.previous]: Math.max(0, at - 1),
    [NAVIGATION_KEYS.next]: Math.min(buttons.length - 1, at + 1),
  }
  const to = destinations[event.key]
  if (to === undefined) return
  event.preventDefault()
  walkFocus(buttons[to])
}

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

const status = computed(() => {
  if (held.value) return shown.value ? t('platform.states.loading') : ''
  if (failed.value) return t('commits.unavailable')
  if (listing.value?.truncated) return t('commits.limitedFiles')
  if (listing.value && !listing.value.files.length) return t('commits.empty')
  return ''
})
const comparison = computed(() => {
  const revision = props.hash.slice(0, 12)
  if (!listing.value) return revision
  const base = listing.value.base
  return base
    ? t('commits.compared', { base: base.slice(0, 12), revision })
    : t('commits.initial', { revision })
})
const fileSelected = (file: string) => file === selected.value
const fileSign = (file: string) => (fileSelected(file) ? 'disclosure-open' : 'disclosure-closed')
const chooseFile = (file: string) => read(fileSelected(file) ? '' : file)
function fileReviewed(index: number) {
  const id = listing.value?.file_ids?.[index]
  return Boolean(id && reviewed.value.has(id))
}
const markLabel = (index: number) =>
  t(fileReviewed(index) ? 'commits.reviewed' : 'commits.markRead')
const canMark = computed(() => {
  const group = listing.value
  return Boolean(
    props.space &&
    group?.file_ids?.[selectedIndex.value] &&
    group.file_ids.length === group.files.length &&
    !change.value?.truncated &&
    !change.value?.binary,
  )
})
</script>

<template>
  <div class="changes">
    <div class="overview">
      <h3 class="files-heading">{{ t('commits.files') }}</h3>
      <span class="hint">{{ comparison }}</span>
    </div>
    <p
      role="status"
      class="hint status"
    >
      {{ status }}
    </p>
    <VButton
      v-if="failed && !held"
      size="compact"
      @click="read(selected)"
    >
      {{ t('commits.retry') }}
    </VButton>
    <div
      v-if="listing?.files.length && (!held || selected)"
      class="workspace"
      :class="{ 'has-file': selected }"
    >
      <div
        ref="files"
        class="files"
        role="toolbar"
        aria-orientation="vertical"
        :aria-label="t('commits.files')"
      >
        <ul class="paths">
          <li
            v-for="(file, index) in listing.files"
            :key="file"
          >
            <VButton
              size="compact"
              class="file-toggle"
              variant="text"
              :aria-expanded="fileSelected(file)"
              :tabindex="tabStop(index)"
              @focus="focused = index"
              @keydown="step"
              @click="chooseFile(file)"
            >
              <LineEnd>
                <VIcon
                  :name="fileSign(file)"
                  :size="16"
                />
              </LineEnd>
              <span class="file-label">
                <span
                  class="path"
                  dir="auto"
                  >{{ file }}</span
                >
                <span
                  v-if="fileReviewed(index)"
                  class="reviewed"
                  >{{ t('commits.reviewed') }}</span
                >
              </span>
            </VButton>
          </li>
        </ul>
      </div>
      <div
        v-if="selected && change && !held"
        class="selected"
      >
        <div class="tools">
          <strong
            v-tooltip.clipped="selected"
            class="selected-path one-line"
            dir="auto"
            >{{ selected }}</strong
          >
          <ToggleChip
            v-if="canMark"
            :pressed="fileReviewed(selectedIndex)"
            @toggle="mark(selectedIndex)"
          >
            {{ markLabel(selectedIndex) }}
          </ToggleChip>
        </div>
        <p
          v-if="markFailed"
          role="alert"
          class="hint"
        >
          {{ t('commits.markFailed') }}
        </p>
        <div
          v-if="workingFile"
          class="working"
        >
          <ScreenLink
            v-if="workingFile.href"
            :href="workingFile.href"
            @click="openWorkingDocument"
            @auxclick="openWorkingDocument"
          >
            {{ t('commits.openWorkingFile') }}
          </ScreenLink>
          <VButton
            v-else
            size="inline"
            variant="text"
            :aria-label="workingFileLabel"
            @click="openWorkingFile"
            >{{ t('commits.openWorkingFile') }}</VButton
          >
          <span class="hint">{{ t('commits.workingWarning') }}</span>
        </div>
        <p
          v-if="change.truncated"
          class="hint"
        >
          {{ t('commits.limitedPatch') }}
        </p>
        <p
          v-if="change.binary"
          class="hint"
        >
          {{ t('commits.binary') }}
        </p>
        <ReviewPatchLines
          v-else
          :key="selected"
          :space="reviewSpace"
          :item-id="item.work_item_id"
          :project="repository"
          :commit="hash"
          :base="listing.base"
          :path="selected"
          :place="selectedPlace"
          :patch="change.patch"
          @leave="remember"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.changes {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  min-height: 0;
  container: changes / inline-size;
}

.overview,
.tools,
.working {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
}

.files-heading {
  margin: 0;
  font: var(--font-control);
}

.workspace {
  display: grid;
  flex: 1 1 auto;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-height: 0;

  &.has-file {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  }
}

.files {
  align-self: start;
  min-width: 0;
  min-height: 0;
  max-height: 100%;
  padding: var(--space-2);
  background: var(--color-surface-recess);
  overflow: auto;
  border-radius: var(--radius-control);
  scroll-padding: var(--space-2);
}

.paths {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.file-toggle {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-1);
  align-content: center;
  align-items: first baseline;
  width: 100%;
  max-width: 100%;
  padding-block: var(--space-1);

  &[aria-expanded='true'] {
    --color-button-ink: var(--color-text);
    --color-button-fill: var(--color-surface-active);
    --color-button-fill-hover: var(--color-button-fill);

    font-weight: 700;
  }
}

.file-label {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: first baseline;
  min-width: 0;
}

.path {
  min-width: 0;
  font-family: var(--font-family-mono);
  text-align: start;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.selected {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  min-height: 0;
  padding: var(--space-2);
}

.selected-path {
  flex: 1 1 18ch;
  min-width: 0;
  font: var(--font-code);
}

.working {
  padding-block-end: var(--space-2);
}

.reviewed {
  font: var(--font-note);
}

.status:empty {
  margin-block-end: calc(-1 * var(--space-2));
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

@container changes (width < 700px) {
  .workspace.has-file {
    grid-template-rows: fit-content(25%) minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
