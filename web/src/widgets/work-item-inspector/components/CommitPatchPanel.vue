<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useIntersectionObserver } from '@vueuse/core'

import { useDocumentLinks } from '@/entities/project-document/documentLinks.ts'
import ReviewPatchLines from '@/entities/work-item/components/ReviewPatchLines.vue'
import type { PatchPlace } from '@/entities/work-item/utils/reviewLines.ts'

import { fetchCommitPatch } from '@/shared/api/api.ts'
import type { CommitFiles, CommitPatch } from '@/shared/api/api.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { opensInPlace } from '@/shared/lib/linkPress.ts'
import { documentParts } from '@/shared/lib/textReferences.ts'
import type { DocumentReference } from '@/shared/lib/textReferences.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{
  continuous: boolean
  hash: string
  index: number
  item: WorkItem
  listing: CommitFiles
  path: string
  repository: string
  reviewed: boolean
  place?: PatchPlace
  space?: string
  remember: (path: string, place: PatchPlace) => void
  toggle: (index: number) => boolean
}>()
const { t } = useI18n()
const panel = ref<HTMLElement | null>(null)
const change = ref<CommitPatch>()
const failed = ref(false)
const pending = ref(false)
const markFailed = ref(false)
const { shown, held } = useLoadingPresence(() => pending.value)
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())
async function load() {
  if (pending.value || change.value) return
  failed.value = false
  pending.value = true
  try {
    change.value = await fetchCommitPatch(
      {
        repository: props.repository,
        hash: props.hash,
        file: props.path,
        item: props.item.work_item_id,
      },
      controller.signal,
    )
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}
const { stop } = useIntersectionObserver(panel, ([entry]) => {
  if (!entry?.isIntersecting) return
  stop()
  void load()
})
onMounted(() => {
  if (!props.continuous) {
    stop()
    void load()
  }
})
const canMark = computed(() =>
  Boolean(
    props.space &&
    props.listing.file_ids?.[props.index] &&
    props.listing.file_ids.length === props.listing.files.length &&
    change.value &&
    !change.value.truncated &&
    !change.value.binary,
  ),
)
const markLabel = computed(() => t(props.reviewed ? 'commits.reviewed' : 'commits.markRead'))
function mark() {
  markFailed.value = !props.toggle(props.index)
}
const documentLink = useDocumentLinks(() => ({ project: props.repository, exact: true }))
const workingFile = computed(() => {
  if (!props.path || !change.value) return undefined
  const reference: DocumentReference = {
    kind: 'document',
    strength: 'strong',
    value: props.path,
  }
  const parts = documentParts(reference)
  if (parts.paths.length !== 1 || parts.paths[0] !== props.path || parts.suffix) return null
  const link = documentLink(reference)
  if (link?.busy) return undefined
  return link && !link.copies ? link : null
})
const workingFileLabel = computed(
  () =>
    `${t('commits.openWorkingFile')} · ${workingFile.value?.title ?? ''} · ${t('commits.workingWarning')}`,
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

const visiblePatch = computed(() => {
  const patch = change.value?.patch ?? ''
  const header = patch.indexOf('\n@@ ')
  return !patch.startsWith('diff --git ') || header < 0
    ? patch
    : patch.slice(0, header + 1).replaceAll(/^(?:diff --git |index |--- |\+\+\+ ).*\n/gmu, '') +
        patch.slice(header + 1)
})
</script>
<template>
  <div
    ref="panel"
    class="selected"
    :class="{ continuous }"
  >
    <div class="tools">
      <strong
        v-tooltip.clipped="path"
        class="selected-path one-line"
        dir="auto"
        >{{ path }}</strong
      >
      <ToggleChip
        v-if="canMark"
        v-tooltip.name="markLabel"
        :aria-label="markLabel"
        :pressed="reviewed"
        plain
        reach
        @toggle="mark"
      >
        <VIcon
          name="check"
          :size="16"
        />
      </ToggleChip>
      <span
        v-if="workingFile === null"
        class="hint"
        >{{ t('commits.copyMissing') }}</span
      >
      <div
        v-if="workingFile"
        class="working"
      >
        <ScreenLink
          v-if="workingFile.href"
          v-tooltip.name="workingFileLabel"
          :href="workingFile.href"
          :aria-label="workingFileLabel"
          :chevron="false"
          @click="openWorkingDocument"
          @auxclick="openWorkingDocument"
        >
          <VIcon
            name="external-link"
            :size="16"
          />
        </ScreenLink>
        <VButton
          v-else
          v-tooltip.name="workingFileLabel"
          size="compact"
          variant="text"
          :aria-label="workingFileLabel"
          icon
          @click="openWorkingFile"
          ><VIcon
            name="external-link"
            :size="16"
        /></VButton>
      </div>
    </div>
    <p
      v-if="markFailed"
      role="alert"
      class="hint"
    >
      {{ t('commits.markFailed') }}
    </p>
    <p
      v-if="failed"
      class="hint"
      role="status"
    >
      {{ t('commits.unavailable') }}
      <VButton
        size="compact"
        @click="load"
        >{{ t('commits.retry') }}</VButton
      >
    </p>
    <WaitBlock
      v-else-if="held"
      form="lines"
      :shown="shown"
      announced
    />
    <template v-else-if="change">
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
        :space="reviewSpace"
        :item-id="item.work_item_id"
        :project="repository"
        :commit="hash"
        :base="listing.base"
        :path="path"
        :place="place"
        :patch="visiblePatch"
        @leave="remember"
      />
    </template>
  </div>
</template>
<style scoped>
.tools,
.working {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.selected {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  min-height: 0;
  padding: var(--space-1);

  &.continuous {
    flex: none;
    min-height: calc(6 * 1lh);
  }
}

.selected-path {
  flex: 1 1 18ch;
  min-width: 0;
  font: var(--font-code);
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
