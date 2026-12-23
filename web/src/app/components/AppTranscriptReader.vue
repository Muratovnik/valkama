<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptLinkView from '@/app/components/TranscriptLinkView.vue'
import { useTranscriptLinks } from '@/app/composables/useTranscriptLinks.ts'
import { useTranscriptPanes } from '@/app/composables/useTranscriptPanes.ts'

import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'

import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import type { OverlayPaneNames, PaneFit } from '@/shared/ui/overlayPanes.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ active: boolean; target: TranscriptSelection }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const {
  behind,
  close,
  leading,
  navigate,
  open,
  register,
  remove,
  returnToChat,
  select,
  stacked,
  tab,
  tabs,
} = useTranscriptPanes()
const ids = useTabIds()
const labels = computed(() => tabs.value.map(({ label, key }) => ({ label, value: key })))
const activeReader = computed(() => props.active && (behind.value || !stacked.value || !tab.value))
function dismiss() {
  if (tab.value) close()
  else emit('close')
}
function choose(key: string) {
  select(key, false)
}
const { context, scope, primary, notice, go } = useTranscriptLinks(props.target, open)
const pane = computed<OverlayPaneNames | null>(() =>
  tab.value
    ? {
        split: {
          leading: leading.value,
          stacked: stacked.value,
          hidden: behind.value,
          selection: tab.value.key,
        },
        label: tab.value.label,
        main: t('transcript.history'),
        resize: t('transcript.resizePane'),
        folded: t('transcript.folded'),
      }
    : null,
)
const fit = (fit: PaneFit | null) => {
  stacked.value = !fit?.fits
  if (!stacked.value) behind.value = false
}
const closeLabel = computed(() => t('workspace.close', { label: tab.value?.label }))
const pinLabel = computed(() =>
  t(tab.value?.pinned ? 'transcript.unpinPane' : 'transcript.pinPane'),
)
const moveLabel = computed(() => t(leading.value ? 'transcript.moveRight' : 'transcript.moveLeft'))

/** Drag the handle across the split or activate the same button to swap sides. */
const travel = ref(0)
let start = 0
let moved = false
function grab(event: PointerEvent) {
  if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return
  start = event.clientX
  moved = false
  event.currentTarget.setPointerCapture(event.pointerId)
}
function drag(event: PointerEvent) {
  if (
    !(event.currentTarget instanceof HTMLElement) ||
    !event.currentTarget.hasPointerCapture(event.pointerId)
  )
    return
  travel.value = event.clientX - start
  moved ||= Math.abs(travel.value) > 6
}
function drop(event: PointerEvent) {
  if (moved && event.type === 'pointerup') {
    leading.value = event.clientX < window.innerWidth / 2
  }
  travel.value = 0
}
function swap(event: MouseEvent) {
  if (!moved || event.detail === 0) leading.value = !leading.value
  moved = false
}
</script>

<template>
  <TranscriptPanel
    :target="target"
    :active="activeReader"
    :pane="pane"
    @pane-close="close"
    @pane-fit="fit"
    @close="dismiss"
  >
    <template #actions><slot name="actions" /></template>
    <template #reader-actions>
      <VButton
        v-if="behind && tab"
        v-tooltip.name="tab.label"
        size="compact"
        variant="ghost"
        :aria-label="tab.label"
        icon
        @click="select(tab.key)"
      >
        <VIcon
          name="arrow-right"
          :size="16"
        />
      </VButton>
    </template>
    <template
      v-if="tab && pane"
      #pane
    >
      <div
        ref="heading"
        class="reader-tools reach-compact-row"
        role="group"
        tabindex="-1"
        :aria-label="t('transcript.linked')"
        data-pane-title
      >
        <VButton
          v-if="!stacked"
          v-tooltip.name="moveLabel"
          class="reader-grip"
          size="compact"
          variant="ghost"
          :style="{ transform: `translateX(${travel}px)` }"
          :aria-label="moveLabel"
          icon
          @pointerdown="grab"
          @pointermove="drag"
          @pointerup="drop"
          @pointercancel="drop"
          @click="swap"
        >
          <VIcon
            name="grip-vertical"
            :size="16"
          />
        </VButton>
        <div class="reader-tabs">
          <SegmentedControl
            size="compact"
            :tabs="ids"
            :options="labels"
            :label="t('transcript.linked')"
            :model-value="tab.key"
            @update:model-value="choose"
          />
        </div>
        <ToggleChip
          v-tooltip.name="pinLabel"
          :aria-label="pinLabel"
          :pressed="tab.pinned"
          reach
          @toggle="tab.pinned = !tab.pinned"
        >
          <VIcon
            name="pin"
            :size="16"
          />
        </ToggleChip>
        <VButton
          v-if="stacked"
          v-tooltip.name="t('transcript.returnToChat')"
          size="compact"
          variant="ghost"
          :aria-label="t('transcript.returnToChat')"
          icon
          @click="returnToChat"
        >
          <VIcon
            name="arrow-left"
            :size="16"
          />
        </VButton>
        <VButton
          v-tooltip.name="closeLabel"
          size="compact"
          variant="ghost"
          :aria-label="closeLabel"
          icon
          @click="close"
        >
          <VIcon
            name="close"
            :size="16"
          />
        </VButton>
      </div>
      <TabPanel
        v-for="row in tabs"
        v-show="row === tab"
        :key="row.key"
        class="reader-panel"
        :tabs="ids"
        :value="row.key"
      >
        <TranscriptLinkView
          :ref="(view) => register(row.key, view as InstanceType<typeof TranscriptLinkView> | null)"
          :link="row.link"
          :context="context"
          :scope="scope"
          :primary="primary"
          @notice="notice"
          @go="go"
          @close="remove(row.key)"
          @navigate="(link) => navigate(row.key, link)"
        />
      </TabPanel>
    </template>
  </TranscriptPanel>
</template>

<style scoped>
.reader-tools {
  display: flex;
  flex: none;
  align-items: center;
  min-width: 0;
  padding: 0 var(--space-2) var(--space-2);
}

.reader-grip {
  touch-action: none;
  cursor: grab;

  &:active {
    cursor: grabbing;
  }
}

.reader-tabs {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  gap: var(--space-1);
  min-width: 0;
  overflow-x: auto;
}

.reader-panel {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
