<script setup lang="ts">
/**
 * The file toolbar stays outside the patch scroller. The arrows move focus and
 * Enter selects a file, so a walk down the list never starts a series of patch reads.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useResizeObserver } from '@vueuse/core'

import CommitPatchPanel from '@/widgets/work-item-inspector/components/CommitPatchPanel.vue'
import CommitVersions from '@/widgets/work-item-inspector/components/CommitVersions.vue'

import { useFileReview } from '@/entities/work-item/composables/useFileReview.ts'
import type { PatchPlace } from '@/entities/work-item/utils/reviewLines.ts'

import { fetchCommitFiles } from '@/shared/api/api.ts'
import type { CommitFiles } from '@/shared/api/api.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import LineEnd from '@/shared/ui/LineEnd.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import { useMarkWalk } from '@/shared/ui/useMarkWalk.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{ hash: string; item: WorkItem; repository: string; space?: string }>()
const { t } = useI18n()
const listing = ref<CommitFiles>()
const selected = ref('')
const failed = ref(false)
const pending = ref(false)
const { fileIds: reviewed, toggle: toggleReadFile } = useFileReview(
  () => props.item,
  () => props.space ?? '',
)
const places = new Map<string, PatchPlace>()
const remember = (path: string, place: PatchPlace) => places.set(path, place)
const workspace = ref<HTMLElement | null>(null)
const wide = ref(false)
const showAll = ref(false)
useResizeObserver(workspace, ([entry]) => {
  wide.value = Boolean(entry && entry.contentRect.width >= 700)
})
const many = computed(() => (listing.value?.files.length ?? 0) > 1)
const continuous = computed(() => showAll.value && wide.value && many.value)
const panels = ref<HTMLElement | null>(null)
const visibleFiles = computed(() =>
  (listing.value?.files ?? []).flatMap((file, index) =>
    continuous.value || file === selected.value ? [{ file, index }] : [],
  ),
)
const progress = computed(() => {
  const group = listing.value
  if (!props.space || !group?.file_ids?.length || group.files.length !== group.file_ids.length)
    return ''
  return t('commits.progress', {
    done: group.file_ids.filter((id) => reviewed.value.has(id)).length,
    total: group.files.length,
  })
})
const files = ref<HTMLElement | null>(null)
useResizeObserver(files, () => {
  const active = document.activeElement
  if (active && files.value?.contains(active)) active.scrollIntoView?.({ block: 'nearest' })
})

// Reka's RovingFocusGroup takes Page Up/Down from the scroller and focuses without
// walkFocus's nearest-edge scroll. Each file is a line with a single stop.
const lines = computed(() => listing.value?.files.map((file) => [file]) ?? [])
const { markAttrs } = useMarkWalk(files, () => lines.value, { vertical: true })

function mark(index: number) {
  const group = listing.value
  if (!group?.file_ids || group.files.length !== group.file_ids.length) return false
  return toggleReadFile({
    repository: props.repository,
    hash: props.hash,
    fileId: group.file_ids[index],
    all: group.file_ids,
    partial: group.truncated,
  })
}

const { shown, held } = useLoadingPresence(() => pending.value)
let current: AbortController | undefined
onBeforeUnmount(() => current?.abort())

/** An aborted response can still settle after the next file has been chosen. */
async function read() {
  current?.abort()
  failed.value = false
  const next = new AbortController()
  current = next
  const { repository, hash } = props
  pending.value = true
  try {
    const answer = await fetchCommitFiles(repository, hash, next.signal, props.item.work_item_id)
    if (!next.signal.aborted) {
      listing.value = answer
      selected.value = answer.files[0] ?? ''
    }
  } catch {
    if (!next.signal.aborted) failed.value = true
  } finally {
    if (!next.signal.aborted) pending.value = false
  }
}

onMounted(() => void read())

const status = computed(() => {
  if (held.value) return ''
  if (failed.value) return t('commits.unavailable')
  if (listing.value?.truncated) return t('commits.limitedFiles')
  if (listing.value && !listing.value.files.length) return t('commits.empty')
  return ''
})
const placeFor = (file: string) => places.get(file)
const directory = (file: string) => file.slice(0, file.lastIndexOf('/') + 1)
const branch = (file: string, index: number) => {
  const folder = directory(file)
  return wide.value && directory(listing.value?.files[index - 1] ?? '') !== folder ? folder : ''
}
const fileLabel = (file: string) => (wide.value ? file.slice(directory(file).length) : file)
const fileSelected = (file: string) => file === selected.value
const fileSign = (file: string) => (fileSelected(file) ? 'disclosure-open' : 'disclosure-closed')
function fileReviewed(index: number) {
  const id = listing.value?.file_ids?.[index]
  return Boolean(id && reviewed.value.has(id))
}
watch(
  continuous,
  (show) => {
    if (show) chooseFile(selected.value)
  },
  { flush: 'post' },
)
function chooseFile(file: string) {
  selected.value = file
  if (continuous.value) {
    const panel =
      panels.value?.querySelectorAll<HTMLElement>('[data-file-panel]')[
        listing.value?.files.indexOf(file) ?? -1
      ]
    panel?.scrollIntoView({ block: 'start' })
  }
}
</script>

<template>
  <div class="changes">
    <div class="overview">
      <CommitVersions
        :repository="repository"
        :hash="hash"
        :base="listing?.base"
      />
      <span
        v-if="progress"
        class="hint"
        >{{ progress }}</span
      >
      <ToggleChip
        v-if="many && wide"
        :pressed="continuous"
        @toggle="showAll = !showAll"
        >{{ t('commits.continuous') }}</ToggleChip
      >
    </div>
    <WaitBlock
      v-if="held"
      form="rows"
      :shown="shown"
    />
    <p
      role="status"
      class="hint status"
    >
      {{ status }}
    </p>
    <VButton
      v-if="failed && !held"
      size="compact"
      @click="read()"
    >
      {{ t('platform.actions.retry') }}
    </VButton>
    <div
      v-if="listing?.files.length && (!held || selected)"
      ref="workspace"
      class="workspace"
      :class="{ 'has-file': many }"
    >
      <div
        v-if="many"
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
            <span
              v-if="branch(file, index)"
              class="path folder"
              dir="auto"
              >{{ branch(file, index) }}</span
            >
            <VButton
              size="compact"
              class="file-toggle"
              variant="text"
              :aria-label="file"
              :aria-expanded="fileSelected(file)"
              v-bind="markAttrs(file)"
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
                  >{{ fileLabel(file) }}</span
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
        ref="panels"
        class="panels"
        :class="{ continuous }"
      >
        <CommitPatchPanel
          v-for="{ file, index } in visibleFiles"
          :key="file"
          :listing="listing"
          :path="file"
          :index="index"
          :item="item"
          :space="space"
          :hash="hash"
          :repository="repository"
          :toggle="mark"
          :reviewed="fileReviewed(index)"
          :continuous="continuous"
          :place="placeFor(file)"
          :remember="remember"
          data-file-panel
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

.overview {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
}

.panels {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;

  &.continuous {
    position: relative;
    gap: var(--space-3);
    overflow: auto;
  }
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
  position: relative;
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

.folder {
  display: block;
  margin-block-end: var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-detail);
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

    font-weight: 600;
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

.reviewed {
  font: var(--font-detail);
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
