<script
  setup
  lang="ts"
  generic="
    T extends {
      key: string
      label: string
      kind: string
      icon: string
      typeName?: string
      dirty?: boolean
    }
  "
>
/**
 * A panel's data-key and the matching button's data-close-tab identify their tab. Panels keep their DOM position while the two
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
const activePanel = computed(() => ids.panel(props.active))
const closable = computed(() => props.tabs.length > 1 || selected.value?.kind !== 'module')

// Shrink a shared beginning first. Keep the distinguishing word in view even
// when the rest of the name is longer than the entire strip.
function splitLabel(label: string) {
  let shared = 0
  for (const other of props.tabs) {
    if (other.label === label) continue
    let at = 0
    while (at < label.length && label[at] === other.label[at]) at++
    shared = Math.max(shared, at)
  }
  if (shared < 8 || shared === label.length) return [label]
  const space = label.lastIndexOf(' ', shared - 1)
  const cut = space > shared - 8 ? space + 1 : shared - 1
  return [label.slice(0, cut), label.slice(cut)]
}

const options = computed(() =>
  props.tabs.map((tab) => ({
    ...tab,
    value: tab.key,
    parts: splitLabel(tab.label),
    name: [tab.typeName, tab.label].filter(Boolean).join(' '),
  })),
)

const columnsForTabs = computed(() =>
  options.value
    .map(({ label }) => (label.length > 12 ? 'var(--long-tab)' : 'max-content'))
    .join(' '),
)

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
// A close may remove the focused button without changing selection. Keep the
// fallback while the router restores a module after the last reader closes.
let returnToStrip = false
watch(
  [() => props.active, right, compact, () => props.tabs.length],
  async ([key, beside, , count], [previous, wasBeside, , before]) => {
    const focused = document.activeElement
    const origin = focused?.closest('.workspace-panel')
    const inside = focused && workspace.value?.contains(focused)
    const inStrip = focused?.closest('[data-workspace-tabs]')
    if (count < before) returnToStrip = Boolean(inStrip)
    if (!count) return
    // Both Escape on a tab and its close button can remove the focused
    // control. Give the original link first refusal in either case.
    const closedFromStrip = returnToStrip
    returnToStrip = false
    await nextTick()
    if (key !== props.active || overlayTop() !== null) return
    const panel = workspace.value?.querySelector(`[data-key="${key}"]`)
    if ((previous !== key || (wasBeside && !beside)) && panel && (!inStrip || closedFromStrip)) {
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
      if (!closedFromStrip && panel.querySelector('[data-workspace-card]')) return
    }
    if (
      ((inside || closedFromStrip) && focusOnNothing()) ||
      (inside && document.activeElement === focused && focused.closest('[inert]'))
    )
      focusSelected()
  },
)

function close(key: string) {
  if (closable.value) emit('close', key)
}

const neighbors = computed<Extract<MenuEntry, { kind: 'action' }>[]>(() =>
  options.value
    .filter((tab) => tab.key !== props.active)
    .map((tab) => ({
      key: tab.key,
      kind: 'action',
      label: t('workspace.split', { label: tab.name }),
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
        tabs-only
      >
        <div
          class="workspace-row reach-room"
          :class="{ closable }"
          :style="{ gridTemplateColumns: columnsForTabs }"
        >
          <SegmentedControl
            size="document"
            :tabs="ids"
            :options="options"
            :label="t('workspace.tabs')"
            :model-value="active"
            @update:model-value="emit('select', $event)"
            @keydown.delete.prevent="close(active)"
          >
            <template #option="{ index: position }">
              <span
                v-if="options[position]"
                class="workspace-tab"
              >
                <VIcon
                  :name="options[position].icon"
                  :size="16"
                />
                <span
                  v-if="options[position].value === right"
                  class="visually-hidden"
                  >{{ t('workspace.right') }}</span
                >
                <span class="visually-hidden">{{ options[position].name }}</span>
                <span
                  v-tooltip.clipped="options[position].label"
                  aria-hidden="true"
                  class="workspace-label"
                  ><span
                    v-for="(part, i) in options[position].parts"
                    :key="i"
                    class="one-line"
                    >{{ part }}</span
                  ></span
                >
                <template v-if="options[position].dirty">
                  <span aria-hidden="true">●</span>
                  <span class="visually-hidden">{{ t('workspace.dirty') }}</span>
                </template>
                <VIcon
                  v-if="options[position].value === right"
                  name="split"
                  :size="16"
                />
              </span>
            </template>
          </SegmentedControl>
          <template v-if="closable">
            <VButton
              v-for="(tab, position) in options"
              :key="tab.key"
              v-tooltip.name="t('workspace.close', { label: tab.name })"
              class="workspace-close reach-grow"
              size="inline"
              variant="ghost"
              tabindex="-1"
              :style="{ gridColumn: position + 1 }"
              :data-close-tab="tab.key"
              :aria-label="t('workspace.close', { label: tab.name })"
              icon
              @click="close(tab.key)"
            >
              <VIcon
                name="close"
                :size="16"
              />
            </VButton>
          </template>
        </div>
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
  padding: var(--space-1) var(--space-3) 0;
  background: var(--color-navigation);
  container-type: inline-size;
}

.workspace-close {
  grid-row: 1;
  place-self: center end;
  margin-inline-end: var(--space-1);
}

.workspace-tabs {
  --space-dialog-inset: 0px;

  flex: 1;
}

.workspace-row {
  /* Use the header's width. Measuring from the strip itself makes its scroll
     arrows shrink the tabs enough to hide the arrows on the next frame. */
  --long-tab: minmax(
    min(14rem, 100cqi - 2 * (var(--space-6) + var(--space-8)) - var(--size-scrollbar)),
    max-content
  );
  --space-document-end: var(--space-3);

  display: grid;
  column-gap: var(--space-half);
  min-width: min-content;

  &.closable {
    --space-document-end: calc(var(--reach-target) + var(--space-2));
  }
}

.workspace-tab {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}

.workspace-label {
  display: flex;
  min-width: 0;
  white-space: pre;

  .one-line {
    white-space: inherit;

    & + .one-line {
      flex-shrink: 0.1;
    }
  }
}

.workspace-panes {
  display: grid;
  flex: 1;
  grid-template-rows: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  padding-top: var(--space-1);
  background: var(--color-canvas);
}

.workspace-panel {
  grid-area: 1 / 1;
  overflow: auto;
  container: main workspace / inline-size;

  /* Keep the scroll container and its measured rows at their real size. A child
     can set visibility back to visible (Vue Flow does this for measured nodes).
     Suppress the whole panel's paint as well, including such descendants. */
  &[inert] {
    opacity: 0;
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
