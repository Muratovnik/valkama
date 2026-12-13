<script setup lang="ts" generic="T extends { key: string; label: string; dirty?: boolean }">
/**
 * A panel's data-key identifies its tab. Panels keep their DOM position while the two
 * visible ones exchange grid columns, so changing sides keeps drafts and scroll offsets.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize, useEventListener } from '@vueuse/core'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { INSPECTOR_KEYBOARD_STEP, INSPECTOR_MIN_WIDTH } from '@/shared/lib/shellLayout.ts'
import ChoiceStrip from '@/shared/ui/ChoiceStrip.vue'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import { usePaneWalk } from '@/shared/ui/overlayPanes.ts'
import OverlayResizer from '@/shared/ui/OverlayResizer.vue'
import { overlayTop } from '@/shared/ui/overlayStack.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{ active: string; side: string | null; tabs: readonly T[] }>()
const emit = defineEmits<{
  close: [key: string]
  compact: [value: boolean]
  join: []
  select: [key: string]
  split: [key: string]
  swap: []
}>()
defineSlots<{
  default: (scope: { tab: T; visible: boolean }) => unknown
  empty?: () => unknown
}>()

const { t } = useI18n()
const ids = useTabIds()
const index = computed(() => props.tabs.findIndex((tab) => tab.key === props.active))
const selected = computed(() => props.tabs[index.value])
const options = computed(() => props.tabs.map((tab) => ({ label: tab.label, value: tab.key })))
const dirty = computed(() => new Set(props.tabs.filter((tab) => tab.dirty).map((tab) => tab.key)))
const isDirty = (key: string) => dirty.value.has(key)
const activePanel = computed(() => ids.panel(props.active))
const closeLabel = computed(() => t('workspace.close', { label: selected.value?.label ?? '' }))

const workspace = useTemplateRef('workspace')
const { width } = useElementSize(workspace)
const GRIP = 12
const available = computed(() => Math.floor(width.value) - GRIP)
const compact = computed(() => available.value < 2 * INSPECTOR_MIN_WIDTH)
const right = computed(() => (compact.value ? null : props.side))
// The pane itself is a fallback for F6 only. A pointer press on a card label
// must not turn its enclosing pane into the return destination.
const paneTabindex = computed(() => (right.value ? -1 : undefined))
const visible = (key: string) => key === props.active || key === right.value
const onRight = (key: string) => key === right.value

watch(compact, (value) => emit('compact', value), { immediate: true })

function focusSelected() {
  workspace.value
    ?.querySelector<HTMLElement>('.workspace-tabs [aria-selected="true"]')
    ?.focus({ preventScroll: true })
}

// Returning from a document or a related card should land on the link that
// opened it. The panel owns that memory and releases it on unmount.
const { lastFocus, notePaneFocus, walkPanes } = usePaneWalk(
  () => workspace.value,
  '[data-workspace-panel]',
)
useEventListener(workspace, 'focusin', notePaneFocus)
useEventListener(workspace, 'keydown', (event) => {
  if (event.key === 'F6' && !event.defaultPrevented && right.value && overlayTop() === null)
    walkPanes(event)
})
watch([() => props.active, right, compact], async ([key, beside], [previous, wasBeside]) => {
  const focused = document.activeElement
  const origin = focused?.closest('.workspace-panel')
  const inside = focused && workspace.value?.contains(focused)
  await nextTick()
  if (key !== props.active || overlayTop() !== null) return
  const panel = workspace.value?.querySelector(`[data-key="${key}"]`)
  if (
    (previous !== key || (wasBeside && !beside)) &&
    panel &&
    !focused?.closest('[data-workspace-tabs]')
  ) {
    const remembered = lastFocus.get(panel)
    if (
      (origin || focusOnNothing()) &&
      remembered &&
      remembered !== panel &&
      panel.contains(remembered)
    )
      placeFocus(remembered, { preventScroll: true })
    // A newly mounted card handles its own opening focus, including a lazy
    // inspector replacing its loading frame. Give it time to do so.
    if (panel.querySelector('[data-workspace-card]')) return
  }
  if (
    inside &&
    (focusOnNothing() || (document.activeElement === focused && focused.closest('[inert]')))
  )
    focusSelected()
})

function close() {
  if (props.tabs.length < 2) return
  emit('close', props.active)
}

const neighbors = computed<Extract<MenuEntry, { kind: 'action' }>[]>(() =>
  props.tabs
    .filter((tab) => tab.key !== props.active)
    .map((tab) => ({
      key: tab.key,
      kind: 'action',
      label: t('workspace.split', { label: tab.label }),
      select: () => {
        emit('split', tab.key)
        void nextTick(focusSelected)
      },
    })),
)

const fraction = ref(0.5)
const maximum = computed(() => available.value - INSPECTOR_MIN_WIDTH)
function bound(value: number) {
  return Math.min(maximum.value, Math.max(INSPECTOR_MIN_WIDTH, Math.round(value)))
}
const left = computed(() => bound(available.value * fraction.value))
const widthLabel = computed(() =>
  t('workspace.width', { percent: Math.round((left.value * 100) / available.value) }),
)
const columns = computed(() =>
  right.value ? `${left.value}px ${GRIP}px minmax(0, 1fr)` : 'minmax(0, 1fr)',
)

function resize(event: KeyboardEvent) {
  const step = INSPECTOR_KEYBOARD_STEP
  const targets: Record<string, number> = {
    ArrowLeft: left.value - step,
    ArrowRight: left.value + step,
    Home: INSPECTOR_MIN_WIDTH,
    End: maximum.value,
  }
  const value = targets[event.key]
  if (value === undefined) return
  event.preventDefault()
  fraction.value = bound(value) / available.value
}

let offset = 0
function grab(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  offset = event.clientX - left.value
}

function drag(event: PointerEvent) {
  const handle = event.currentTarget as HTMLElement
  if (handle.hasPointerCapture(event.pointerId) && event.isPrimary)
    fraction.value = bound(event.clientX - offset) / available.value
}
</script>

<template>
  <div
    ref="workspace"
    class="app-workspace"
  >
    <div
      v-if="selected"
      class="workspace-header reach-compact-row"
      data-workspace-tabs
    >
      <ChoiceStrip
        class="workspace-tabs"
        :chosen="index"
      >
        <SegmentedControl
          size="compact"
          :tabs="ids"
          :options="options"
          :label="t('workspace.tabs')"
          :model-value="active"
          @update:model-value="emit('select', $event)"
          @keydown.delete.prevent="close"
        >
          <template #option="{ option }">
            <span class="workspace-tab">
              <VIcon
                v-if="option.value === right"
                name="split"
                :size="16"
              />
              <span
                v-if="option.value === right"
                class="visually-hidden"
                >{{ t('workspace.right') }}</span
              >
              <span
                v-tooltip.clipped="option.label"
                class="workspace-label one-line"
                >{{ option.label }}</span
              >
              <template v-if="isDirty(option.value)">
                <span aria-hidden="true">●</span>
                <span class="visually-hidden">{{ t('workspace.dirty') }}</span>
              </template>
            </span>
          </template>
        </SegmentedControl>
      </ChoiceStrip>
      <template v-if="right">
        <VButton
          v-tooltip.name="t('workspace.swap')"
          class="workspace-swap"
          size="compact"
          variant="ghost"
          :aria-label="t('workspace.swap')"
          icon
          @click="emit('swap')"
        >
          <VIcon
            name="swap"
            :size="18"
          />
        </VButton>
        <VButton
          v-tooltip.name="t('workspace.join')"
          class="workspace-join"
          size="compact"
          variant="ghost"
          :aria-label="t('workspace.join')"
          icon
          @click="emit('join')"
        >
          <VIcon
            name="join"
            :size="18"
          />
        </VButton>
      </template>
      <template v-else-if="!compact">
        <span
          v-if="neighbors.length > 1"
          class="workspace-split"
        >
          <VMenu
            size="compact"
            icon="split"
            :label="t('workspace.beside')"
            :entries="neighbors"
          />
        </span>
        <VButton
          v-else-if="neighbors[0]"
          v-tooltip.name="neighbors[0].label"
          class="workspace-split"
          size="compact"
          variant="ghost"
          :aria-label="neighbors[0].label"
          icon
          @click="neighbors[0].select"
        >
          <VIcon
            name="split"
            :size="18"
          />
        </VButton>
      </template>
      <VButton
        v-if="tabs.length > 1"
        v-tooltip.name="closeLabel"
        class="workspace-close"
        size="compact"
        variant="ghost"
        :aria-label="closeLabel"
        icon
        @click="close"
      >
        <VIcon
          name="close"
          :size="18"
        />
      </VButton>
    </div>
    <div
      v-if="tabs.length"
      class="workspace-panes"
      :style="{ gridTemplateColumns: columns }"
    >
      <TabPanel
        v-for="entry in tabs"
        :key="entry.key"
        class="workspace-panel"
        :tabindex="paneTabindex"
        :data-key="entry.key"
        :inert="!visible(entry.key)"
        :tabs="ids"
        :value="entry.key"
        :class="{ 'on-right': onRight(entry.key) }"
        data-workspace-panel
      >
        <slot
          :tab="entry"
          :visible="visible(entry.key)"
        />
      </TabPanel>
      <div
        v-if="right"
        class="workspace-edge"
      >
        <OverlayResizer
          class="workspace-grip"
          :controls="activePanel"
          :label="widthLabel"
          :minimum="INSPECTOR_MIN_WIDTH"
          :maximum="maximum"
          :now="left"
          @keydown="resize"
          @pointerdown="grab"
          @pointermove="drag"
        />
      </div>
    </div>
    <slot
      v-else
      name="empty"
    />
  </div>
</template>

<style scoped>
.app-workspace,
.workspace-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.workspace-header {
  display: flex;
  flex: none;
  align-items: center;
  padding: var(--space-1) var(--space-3);
}

.workspace-tabs {
  --space-dialog-inset: 0px;

  flex: 1;
}

.workspace-tab {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}

.workspace-label {
  max-width: min(28ch, 42cqi);
}

.workspace-panes {
  display: grid;
  flex: 1;
  grid-template-rows: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}

.workspace-panel {
  grid-area: 1 / 1;
  overflow: auto;
  container: main workspace / inline-size;

  /* A retained scroll container must keep its size. Collapsing it while a
     tab is hidden also resets measured positions and virtual lists. */
  &[inert] {
    pointer-events: none;
    visibility: hidden;
  }

  &.on-right {
    grid-column: 3;
  }
}

.workspace-edge {
  position: relative;
  grid-area: 1 / 2;
}

.workspace-grip {
  inset: 0;
  width: 100%;
  touch-action: none;
  user-select: none;
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
