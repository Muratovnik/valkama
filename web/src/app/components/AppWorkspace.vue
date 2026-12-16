<script
  setup
  lang="ts"
  generic="
    T extends {
      key: string
      label: string
      kind: string
      icon: string
      openings?: number
      typeName?: string
      dirty?: boolean
    }
  "
>
/**
 * A panel's data-key and its button's data-close-tab identify their tab.
 * data-workspace-active names the one visible pane that owns local shortcuts.
 * data-workspace-side records placement independently of selection. Moving
 * a tab or exchanging grid columns keeps the editor and its scroll owner.
 * data-workspace-tab names a draggable tab. data-workspace-drop marks its
 * prospective destination over the strip or the content (data-workspace-panes).
 * data-workspace-ghost is a noninteractive copy at the pointer, even between targets.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize, useEventListener, useWindowSize } from '@vueuse/core'

import AppWorkspacePanel from '@/app/components/AppWorkspacePanel.vue'
import WorkspaceTabLabel from '@/app/components/WorkspaceTabLabel.vue'
import { useWorkspaceDrag } from '@/app/composables/useWorkspaceDrag.ts'
import { useWorkspaceFocus } from '@/app/composables/useWorkspaceFocus.ts'

import {
  INSPECTOR_KEYBOARD_STEP,
  INSPECTOR_MIN_WIDTH,
  WORKSPACE_GRIP,
  WORKSPACE_PAIR_WIDTH,
} from '@/shared/lib/shellLayout.ts'
import ChoiceStrip from '@/shared/ui/ChoiceStrip.vue'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import OverlayResizer from '@/shared/ui/OverlayResizer.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  active: string
  side: string | null
  tabs: readonly T[]
  activeOnRight?: boolean
}>()
const emit = defineEmits<{
  close: [key: string]
  compact: [value: boolean]
  join: [key?: string]
  reorder: [key: string, index: number]
  select: [key: string]
  split: [key: string, edge?: 'left' | 'right']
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
const closable = computed(() => props.tabs.length > 1 || selected.value?.kind !== 'module')

// Only the strip follows the user's order. Even a keyed DOM move can reset
// scroll positions inside the moved panel. The grid already places each side.
const panels = computed<readonly T[]>((mounted = []) => {
  const order = new Map(mounted.map((tab, position) => [tab.key, position]))
  const rank = (tab: T) => order.get(tab.key) ?? mounted.length
  return [...props.tabs].sort((a, b) => rank(a) - rank(b))
})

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
const header = useTemplateRef('header')
const { width } = useElementSize(workspace)
// A single pane can borrow the rail's space when it splits. The element's
// new size arrives after the rail moves, so keep both minimums until then.
const { width: windowWidth } = useWindowSize()
const compact = computed(() => windowWidth.value < WORKSPACE_PAIR_WIDTH)
const available = computed(
  () => Math.max(WORKSPACE_PAIR_WIDTH, Math.floor(width.value)) - WORKSPACE_GRIP,
)
const neighbor = computed(() => (compact.value ? null : props.side))
const right = computed(() =>
  neighbor.value && props.activeOnRight ? props.active : neighbor.value,
)
const leftPanel = computed(() =>
  ids.panel(neighbor.value && props.activeOnRight ? neighbor.value : props.active),
)
// The pane itself is a fallback for F6 only. A pointer press on a card label
// must not turn its enclosing pane into the return destination.
const paneTabindex = computed(() => (right.value ? -1 : undefined))
const visible = (key: string) => key === props.active || key === neighbor.value
const onRight = (key: string) => key === right.value
const paired = (key: string) => Boolean(neighbor.value && visible(key))
const positionOf = (key: string) => {
  const position = onRight(key) ? 'right' : 'left'
  return visible(key) ? position : undefined
}
function sideLabel(key: string) {
  if (key !== neighbor.value) return ''
  return t(props.activeOnRight ? 'workspace.left' : 'workspace.right')
}
const isInteracting = (key: string) => key === interacting.value
const interacting = ref(props.active)
watch([() => props.active, neighbor], () => {
  interacting.value = props.active
})
useEventListener(
  document,
  ['pointerdown', 'focusin'],
  (event) => {
    const pane =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-workspace-panel]')
        : null
    const key = pane?.dataset.key
    interacting.value = key && visible(key) ? key : props.active
  },
  { capture: true },
)

watch(compact, (value) => emit('compact', value), { immediate: true })

function focusSelected() {
  workspace.value
    ?.querySelector<HTMLElement>('.workspace-tabs [aria-selected="true"]')
    ?.focus({ preventScroll: true })
}

function move(key: string, position: number) {
  if (position < 0 || position >= props.tabs.length) return
  emit('reorder', key, position)
  void nextTick(focusSelected)
}

useEventListener(workspace, 'keydown', (event) => {
  if (event.isComposing) return
  const control = event.target instanceof Element ? event.target : null
  if (!control?.matches('[data-workspace-tabs] [aria-selected="true"]')) return
  if (event.key === 'Delete') {
    event.preventDefault()
    close(props.active)
    return
  }
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  move(props.active, index.value + (event.key === 'ArrowLeft' ? -1 : 1))
})
const arrangement = computed<MenuEntry[]>(() => [
  {
    key: 'previous',
    kind: 'action',
    icon: 'arrow-left',
    label: t('workspace.moveLeft'),
    disabled: index.value < 1,
    opens: true,
    select: () => move(props.active, index.value - 1),
  },
  {
    key: 'next',
    kind: 'action',
    icon: 'arrow-right',
    label: t('workspace.moveRight'),
    disabled: index.value === props.tabs.length - 1,
    opens: true,
    select: () => move(props.active, index.value + 1),
  },
  ...(compact.value || neighbor.value
    ? []
    : (['left', 'right'] as const).map((edge) => ({
        key: edge,
        kind: 'action' as const,
        icon: 'split',
        label: t(edge === 'left' ? 'workspace.placeLeft' : 'workspace.placeRight'),
        opens: true,
        select: () => {
          emit('split', props.active, edge)
          void nextTick(focusSelected)
        },
      }))),
])

const { dragging, preview } = useWorkspaceDrag(
  { root: workspace, header, focusSelected },
  () => !compact.value && props.tabs.length > 1,
  (key) => Boolean(neighbor.value && visible(key)),
  (key, drop) => {
    if (drop.kind === 'order') {
      move(key, drop.index)
      return
    }
    if (drop.kind === 'join') emit('join', key)
    else emit('split', key, drop.kind)
    void nextTick(focusSelected)
  },
)
const carried = computed(() => options.value.find((tab) => tab.key === dragging.value?.key))
const moving = (key: string) => carried.value?.key === key
const hintAtTop = computed(() => preview.value?.kind !== 'order' && preview.value?.hintAtTop)
const hint = computed(() => {
  if (!preview.value || preview.value.kind === 'order') return ''
  if (preview.value.kind === 'join') return t('workspace.join')
  return t(preview.value.kind === 'left' ? 'workspace.placeLeft' : 'workspace.placeRight')
})

useWorkspaceFocus({ workspace, header, props, selected, neighbor, compact, focusSelected })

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

// The grip reports the left pane's width in pixels, and Shift keeps the same
// arrow step. Reka's Splitter writes percentages to the separator even with
// pixel constraints, and Shift+Arrow takes the pane straight to its limit.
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
  right.value ? `${left.value}px ${WORKSPACE_GRIP}px minmax(0, 1fr)` : 'minmax(0, 1fr)',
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
      ref="header"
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
          >
            <template #option="{ index: position }">
              <WorkspaceTabLabel
                v-if="options[position]"
                :tab="options[position]"
                :side="sideLabel(options[position].key)"
                :data-workspace-tab="options[position].key"
                :class="{ moving: moving(options[position].key) }"
              />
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
      <span
        v-if="preview?.kind === 'order'"
        data-workspace-drop="order"
        class="workspace-insertion"
        :style="{ left: `${preview.line}px` }"
      />
      <VMenu
        v-if="options.length > 1"
        size="compact"
        icon="grip-vertical"
        :entries="arrangement"
        :label="t('workspace.arrange')"
      />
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
      :style="{ 'gridTemplateColumns': columns, '--workspace-left': `${left}px` }"
      data-workspace-panes
    >
      <AppWorkspacePanel
        v-for="entry in panels"
        :key="entry.key"
        class="workspace-panel"
        :tabindex="paneTabindex"
        :data-key="entry.key"
        :data-workspace-active="isInteracting(entry.key)"
        :data-workspace-side="positionOf(entry.key)"
        :inert="!visible(entry.key)"
        :tabs="ids"
        :value="entry.key"
        :class="{ 'on-right': onRight(entry.key), 'paired': paired(entry.key) }"
        data-workspace-panel
      >
        <slot
          :tab="entry"
          :visible="visible(entry.key)"
        />
      </AppWorkspacePanel>
      <div
        v-if="right"
        class="workspace-edge"
      >
        <OverlayResizer
          class="workspace-grip"
          :controls="leftPanel"
          :label="widthLabel"
          :minimum="INSPECTOR_MIN_WIDTH"
          :maximum="maximum"
          :now="left"
          @keydown="resize"
          @pointerdown="grab"
          @pointermove="drag"
        />
      </div>
      <div
        v-if="preview && hint"
        class="workspace-drop"
        :class="{ 'hint-at-top': hintAtTop }"
        :data-workspace-drop="preview.kind"
      >
        <span class="workspace-drop-label">{{ hint }}</span>
      </div>
    </div>
    <slot
      v-else
      name="empty"
    />
    <WorkspaceTabLabel
      v-if="carried && dragging"
      class="workspace-ghost reach-room"
      aria-hidden="true"
      :tab="carried"
      :side="sideLabel(carried.key)"
      :data-workspace-ghost="carried.key"
      :class="{ closable }"
      :style="{
        width: `${dragging.width}px`,
        height: `${dragging.height}px`,
        transform: `translate(${dragging.x}px, ${dragging.y}px)`,
      }"
      inert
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
  position: relative;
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

  display: grid;
  column-gap: var(--space-half);
  min-width: min-content;
  touch-action: pan-x;
  user-select: none;
}

.workspace-row,
.workspace-ghost {
  --space-document-end: var(--space-3);

  &.closable {
    --space-document-end: calc(var(--reach-target) + var(--space-2));
  }
}

.moving {
  opacity: 0.6;
}

.workspace-ghost {
  position: fixed;
  inset: 0 auto auto 0;
  z-index: 90;
  padding-inline: var(--space-3) var(--space-document-end);
  color: var(--color-text);
  font: var(--font-control);
  font-size: var(--font-size-dense);
  background: var(--color-surface-active);
  border-radius: var(--radius-control);
  box-shadow: var(--shadow-overlay);
  opacity: 0.97;
  pointer-events: none;
  user-select: none;

  @media (forced-colors: active) {
    outline: var(--size-focus-ring) solid Highlight;
  }
}

.workspace-panes {
  --workspace-left: 50%;

  position: relative;
  display: grid;
  flex: 1;
  grid-template-rows: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  padding-top: var(--space-1);
  background: var(--color-canvas);
  overflow: hidden;
  border-start-start-radius: var(--radius-shell);
}

.workspace-insertion {
  position: absolute;
  inset-block: var(--space-1);
  z-index: 91;
  width: var(--space-1);
  pointer-events: none;

  /* The ends of the insertion mark stay visible without crossing the title. */
  &::before,
  &::after {
    content: '';
    position: absolute;
    inset-inline: 0;
    height: var(--space-2);
    background: var(--color-accent);
    border-radius: var(--radius-control);
  }

  &::after {
    bottom: 0;
  }
}

.workspace-drop {
  position: absolute;
  inset: var(--space-2);
  z-index: 5;
  display: grid;
  place-items: end center;
  padding-block: var(--space-4);
  color: var(--color-text);
  font: var(--font-control);
  background: color-mix(in srgb, var(--color-accent) 12%, transparent);
  border-radius: var(--radius-control);
  outline: var(--size-focus-ring) solid var(--color-accent);
  pointer-events: none;

  &.hint-at-top {
    align-items: start;
  }

  &[data-workspace-drop='left'] {
    right: calc(100% - var(--workspace-left) + var(--space-2));
  }

  &[data-workspace-drop='right'] {
    left: calc(var(--workspace-left) + var(--space-3) + var(--space-2));
  }

  .workspace-drop-label {
    padding: var(--space-2) var(--space-3);
    background: var(--color-surface-sheet);
    border-radius: var(--radius-control);
  }
}

.workspace-panel {
  grid-area: 1 / 1;
  overflow: auto;
  container: main workspace / inline-size;

  &.paired {
    container-name: main workspace paired;
  }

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
