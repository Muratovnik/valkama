<script
  setup
  lang="ts"
  generic="
    T extends {
      key: string
      label: string
      kind: string
      icon: string
      board?: boolean
      boardKey?: string
      openings?: number
      typeName?: string
      dirty?: boolean
      route?: PlatformRoute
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
import { computed, nextTick, reactive, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize, useEventListener, useWindowSize } from '@vueuse/core'

import AppWorkspacePanel from '@/app/components/AppWorkspacePanel.vue'
import WorkspaceDivider from '@/app/components/WorkspaceDivider.vue'
import WorkspaceDropTargets from '@/app/components/WorkspaceDropTargets.vue'
import WorkspaceTabLabel from '@/app/components/WorkspaceTabLabel.vue'
import { useScrollPlaces } from '@/app/composables/useScrollPlaces.ts'
import { useWorkspaceDrag } from '@/app/composables/useWorkspaceDrag.ts'
import { useWorkspaceFocus } from '@/app/composables/useWorkspaceFocus.ts'
import { landingSize, minimumSize, workspaceGeometry } from '@/app/composables/workspaceGeometry.ts'
import { withoutGroup, workspaceLeaves } from '@/app/composables/workspaceGroups.ts'
import type { GroupAction, WorkspaceLayout } from '@/app/composables/workspaceGroups.ts'
import { stripLabelParts, stripLayout } from '@/app/composables/workspaceStrip.ts'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { WORKSPACE_PAIR_WIDTH } from '@/shared/lib/shellLayout.ts'
import ChoiceStrip from '@/shared/ui/ChoiceStrip.vue'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  active: string
  activeGroup: string
  layout: WorkspaceLayout
  tabs: readonly T[]
  /** Goes up as Back or Forward reaches a step of the history (`useWorkspaceHistory`). */
  returns?: number
  prepareCompact: (focused: () => string | undefined) => Promise<void>
}>()
const emit = defineEmits<{
  close: [key: string]
  compact: [value: boolean]
  group: [action: GroupAction]
  reorder: [key: string, index: number]
  select: [key: string]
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

const options = computed(() =>
  props.tabs.map((tab) => ({
    ...tab,
    value: tab.key,
    parts: stripLabelParts(tab, props.tabs),
    name: [tab.typeName, tab.label].filter(Boolean).join(' '),
  })),
)

const workspace = useTemplateRef('workspace')
// Only the strips own tab presses. Keeping these off the panel ancestors also
// leaves the list and its rows free of delegated click handlers.
const headers = ref<HTMLElement[]>([])
const { width, height } = useElementSize(workspace)
const { width: windowWidth } = useWindowSize()
const ratios = reactive(new Map<string, number>())
const minimum = computed(() => minimumSize(props.layout))
// One narrow strip can visit every tab. Keep the actual groups and divider
// positions, so widening restores the same layout.
const needsCompact = computed(
  () =>
    windowWidth.value < Math.max(WORKSPACE_PAIR_WIDTH, minimum.value.width) ||
    (minimum.value.height > minimumSize({ kind: 'group', id: '' }).height &&
      height.value > 0 &&
      height.value < minimum.value.height),
)
const compact = ref(false)
watch(
  needsCompact,
  async (single, _, onCleanup) => {
    let current = true
    onCleanup(() => {
      current = false
    })
    // Keep both panes mounted and interactive until the focused pane has its address.
    // The last group clicked can be stale by the time focus moves to the rail or a menu.
    const panel = document.activeElement?.closest<HTMLElement>('[data-workspace-panel]')
    const key = panel?.dataset.key
    if (single && panel && key && key !== props.active && workspace.value?.contains(panel))
      await props.prepareCompact(() =>
        current && panel.contains(document.activeElement) ? key : undefined,
      )
    if (!current) return
    compact.value = single
    emit('compact', single)
  },
  { immediate: true },
)
const displayed = computed<WorkspaceLayout>(() =>
  compact.value && props.layout.kind === 'split'
    ? { kind: 'group', id: 'all', keys: props.tabs.map((tab) => tab.key), selected: props.active }
    : props.layout,
)
const paired = computed(() => displayed.value.kind === 'split')
const geometry = computed(() =>
  workspaceGeometry(displayed.value, Math.floor(width.value), Math.floor(height.value), ratios),
)
const groups = computed(() => {
  const available = new Map(options.value.map((tab) => [tab.key, tab]))
  return workspaceLeaves(displayed.value).map((group) => {
    const box = geometry.value.groups.get(group.id)
    if (!box) throw new Error('Missing workspace group')
    const listed = group.keys.flatMap((key) => available.get(key) ?? [])
    // The first split can borrow room from navigation, which moves above
    // both panes. Subsequent splits respect the actual destination bounds.
    const horizontal = !compact.value && (box.canSplitX || !paired.value)
    const vertical = !compact.value && box.canSplitY
    const at = paired.value
      ? { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px` }
      : { left: '0', top: '0', width: '100%' }
    const body = {
      ...at,
      height: paired.value ? 'var(--size-workspace-height)' : '100%',
      groupHeight: `${box.height}px`,
    }

    return {
      id: group.id,
      box,
      selected: group.selected,
      ...stripLayout(listed, group.selected, box.width),
      horizontal,
      vertical,
      at,
      body,
    }
  })
})
type VisibleGroup = (typeof groups.value)[number]
function placement(box?: VisibleGroup['at'] & { groupHeight?: string; height?: string }) {
  return {
    'left': box?.left,
    'top': box?.top,
    'width': box?.width,
    'height': box?.height,
    '--workspace-group-height': box?.groupHeight,
  }
}

const isCurrent = (group: VisibleGroup) => compact.value || group.id === props.activeGroup
const currentTab = (group: VisibleGroup, position: number) =>
  paired.value && isCurrent(group) && position === group.index
const hasAddress = (group: VisibleGroup) => group.selected === props.active
const selectedReader = (group: VisibleGroup) =>
  group.tabs[group.index]?.kind === 'module' ? undefined : group.selected
const paneTabindex = computed(() => (paired.value ? -1 : undefined))
const byTab = computed(
  () =>
    new Map(groups.value.flatMap((group) => group.tabs.map((tab) => [tab.key, group] as const))),
)
const visible = (key: string) => byTab.value.get(key)?.selected === key
const interacting = ref(props.active)
const ownsKeys = (key: string) => interacting.value === key
const panelGroup = (key: string) => byTab.value.get(key)?.id
function corners(box: VisibleGroup['box'], edge?: string) {
  const innerEnd = edge === 'left' || box.x + box.width < Math.floor(width.value)
  const innerBottom = edge === 'top' || box.y + box.height < Math.floor(height.value)
  const radius = 'var(--radius-shell)'
  return [
    radius,
    innerEnd ? radius : '0',
    innerEnd && innerBottom ? radius : '0',
    innerBottom ? radius : '0',
  ].join(' ')
}
function panelStyle(key: string) {
  const group = byTab.value.get(key)
  return group && { ...placement(group.body), borderRadius: corners(group.box) }
}
const otherSelections = computed<string[]>((previous) => {
  const keys = groups.value.flatMap(({ selected }) =>
    selected && selected !== props.active ? [selected] : [],
  )
  return previous?.length === keys.length && keys.every((key, index) => previous[index] === key)
    ? previous
    : keys
})
watch([() => props.active, otherSelections], () => {
  interacting.value = props.active
})

function positionOf(key: string) {
  const edge = byTab.value.get(key) === groups.value[0] ? 'left' : 'right'
  return visible(key) ? edge : undefined
}
function sideLabel(key: string) {
  if (groups.value.length !== 2 || key === props.active || !visible(key)) return ''
  if (displayed.value.kind === 'split' && displayed.value.axis === 'y') return ''
  return t(positionOf(key) === 'left' ? 'workspace.left' : 'workspace.right')
}

function firstPanel(node: WorkspaceLayout, id: string): string | undefined {
  if (node.kind === 'group') return undefined
  if (node.id !== id) return firstPanel(node.first, id) ?? firstPanel(node.second, id)
  const group = workspaceLeaves(node.first)[0]
  return group?.selected ? ids.panel(group.selected) : undefined
}

useEventListener(
  document,
  ['pointerdown', 'focusin'],
  (event) => {
    const origin = event.target instanceof Element ? event.target : null
    const panel = origin?.closest<HTMLElement>('[data-workspace-panel]')
    const key = panel?.dataset.key
    interacting.value = key && visible(key) ? key : props.active
    const group = panel?.dataset.group
    if (group && !compact.value && group !== props.activeGroup)
      emit('group', { kind: 'focus', group })
  },
  { capture: true },
)

// Each strip already marks its own visible tab as selected. Choosing that
// tab still activates its group and its address in the outer workspace.
useEventListener(headers, 'click', (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest('[data-workspace-tabs] [aria-selected="true"]')
      : null
  const key = button?.querySelector<HTMLElement>('[data-workspace-tab]')?.dataset.workspaceTab
  if (key && (key !== props.active || byTab.value.get(key)?.id !== props.activeGroup))
    emit('select', key)
})

function focusSelected(strip?: string) {
  const host = workspace.value
  const selected = strip && groups.value.find((group) => group.id === strip)?.selected
  const tab = host?.querySelector<HTMLElement>(`[id="${ids.tab(selected || props.active)}"]`)
  tab?.focus({ preventScroll: true })
}
function change(action: GroupAction) {
  // Local reordering leaves the address alone. Keep subsequent keys (especially
  // Delete) on the selected tab of the strip that received the command.
  const strip =
    action.kind === 'move' && !action.edge && byTab.value.get(action.key)?.id === action.group
      ? action.group
      : undefined
  emit('group', action)
  void nextTick(() => focusSelected(strip))
}
function move(key: string, index: number, group: VisibleGroup) {
  if (index < 0 || index >= group.tabs.length) return
  if (compact.value && props.layout.kind === 'split') {
    emit('reorder', key, index)
    void nextTick(focusSelected)
  } else change({ kind: 'move', key, index, group: group.id })
}
function close(key: string) {
  if (closable.value) emit('close', key)
}

useEventListener(headers, 'keydown', (event) => {
  if (event.isComposing || dragging.value) return
  const control = event.target instanceof Element ? event.target : null
  if (!control?.matches('[data-workspace-tabs] [aria-selected="true"]')) return
  const key = control.querySelector<HTMLElement>('[data-workspace-tab]')?.dataset.workspaceTab
  const group = key && byTab.value.get(key)
  if (!group || !key) return
  if (event.key === 'Delete') {
    event.preventDefault()
    close(key)
    return
  }
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  move(key, group.index + (event.key === 'ArrowLeft' ? -1 : 1), group)
})

const labels = computed(() => ({
  left: t('workspace.placeLeft'),
  right: t('workspace.placeRight'),
  top: t('workspace.placeTop'),
  bottom: t('workspace.placeBottom'),
}))
function arrangement(group: VisibleGroup): MenuEntry[] {
  const key = group.selected
  if (!key) return []
  const actions: MenuEntry[] = []
  if (group.tabs.length > 1) {
    actions.push(
      {
        key: 'previous',
        kind: 'action',
        icon: 'arrow-left',
        label: t('workspace.moveLeft'),
        disabled: group.index < 1,
        opens: true,
        select: () => move(key, group.index - 1, group),
      },
      {
        key: 'next',
        kind: 'action',
        icon: 'arrow-right',
        label: t('workspace.moveRight'),
        disabled: group.index === group.tabs.length - 1,
        opens: true,
        select: () => move(key, group.index + 1, group),
      },
    )
    const edges = [
      ...(group.horizontal ? (['left', 'right'] as const) : []),
      ...(group.vertical ? (['top', 'bottom'] as const) : []),
    ]
    for (const edge of edges) {
      actions.push({
        key: edge,
        kind: 'action',
        icon: 'split',
        label: labels.value[edge],
        opens: true,
        select: () => change({ kind: 'move', key, group: group.id, edge }),
      })
    }
  }
  for (const [i, to] of groups.value.entries()) {
    const name = to.tabs[to.index]?.label
    if (to.id === group.id || !name) continue
    actions.push({
      key: `to-${to.id}`,
      kind: 'action',
      label: t('workspace.toGroup', { number: i + 1, name }),
      opens: true,
      select: () => change({ kind: 'move', key, group: to.id }),
    })
  }
  if (paired.value)
    actions.push(
      {
        key: 'swap',
        kind: 'action',
        label: t('workspace.swap'),
        icon: 'swap',
        opens: true,
        select: () => change({ kind: 'swap', group: group.id }),
      },
      {
        key: 'join',
        kind: 'action',
        label: t('workspace.join'),
        icon: 'join',
        opens: true,
        select: () => change({ kind: 'join' }),
      },
      {
        key: 'close-group',
        kind: 'action',
        label: t('workspace.mergeGroup'),
        opens: true,
        select: () => change({ kind: 'close', group: group.id }),
      },
    )
  if (!paired.value && !compact.value) actions.push(...neighbors.value)
  return actions
}

const { dragging, preview } = useWorkspaceDrag(
  { root: workspace, headers, focusSelected },
  () => !compact.value,
  destinations,
  (key, drop) => {
    if (drop.kind === 'order' && compact.value && props.layout.kind === 'split') {
      emit('reorder', key, drop.index)
      void nextTick(focusSelected)
      return
    }
    const group = drop.group
    if (drop.kind === 'order') change({ kind: 'move', key, group, index: drop.index })
    else if (drop.kind === 'join') change({ kind: 'move', key, group })
    else change({ kind: 'move', key, group, edge: drop.kind })
  },
)
const dividers = computed(() =>
  geometry.value.dividers.map((divider) => ({
    ...divider,
    controls: firstPanel(displayed.value, divider.id) ?? ids.panel(props.active),
    label: t(divider.axis === 'x' ? 'workspace.width' : 'workspace.height', {
      percent: divider.percent,
    }),
  })),
)
// Keep the outer divider preference across an explicit join and re-split.
// A nested divider belongs only to its own branch.
const outerRatio = new Map<'x' | 'y', number>()
watch(
  () => props.layout,
  (layout, previous) => {
    if (layout.kind === 'split' && previous.kind === 'group') {
      const saved = outerRatio.get(layout.axis)
      if (saved !== undefined) ratios.set(layout.id, saved)
    }
  },
)
// Compact mode only hides dividers. Retire a position when its split is gone.
watch(
  () => workspaceLeaves(displayed.value),
  () => {
    if (compact.value) return
    const remaining = new Set(geometry.value.dividers.map(({ id }) => id))
    for (const id of ratios.keys()) if (!remaining.has(id)) ratios.delete(id)
  },
)
function resize(id: string, value: number) {
  const layout = props.layout
  if (layout.kind === 'split' && layout.id === id) outerRatio.set(layout.axis, value)
  ratios.set(id, value)
}
// Hit-test the current panes, but draw the landing where the pane will be
// after its neighbour gives up its last tab and the divider disappears.
const projected = computed(() => {
  const source = dragging.value && byTab.value.get(dragging.value.key)
  if (!source || source.tabs.length > 1 || !paired.value) return geometry.value.groups
  const layout = withoutGroup(displayed.value, source.id)
  return workspaceGeometry(layout, width.value, height.value, ratios).groups
})
function destinations(id: string) {
  const box = projected.value.get(id)
  const join = paired.value && id !== sourceGroup.value
  return {
    horizontal: Boolean(box && (box.canSplitX || !paired.value)),
    vertical: Boolean(box?.canSplitY),
    join,
  }
}
const dropTarget = (group: VisibleGroup) =>
  preview.value?.group === group.id ? preview.value.kind : null
function landing(group: VisibleGroup) {
  const edge = dropTarget(group)
  const box = projected.value.get(group.id)
  if (!box || !edge || edge === 'order') return {}
  const { x, y, width, height } = group.box
  const inset = [
    box.y - y,
    x + width - box.x - box.width,
    y + height - box.y - box.height,
    box.x - x,
  ]
    .map((value) => `${value}px`)
    .join(' ')
  const borderRadius = corners(box, edge)
  if (edge === 'join') return { inset, borderRadius }
  const size = landingSize(box, edge, paired.value ? undefined : outerRatio)
  return { inset, borderRadius, ...size }
}
const carried = computed(() => options.value.find((tab) => tab.key === dragging.value?.key))
const moving = (key: string) => carried.value?.key === key
const sourceGroup = computed(() => dragging.value && byTab.value.get(dragging.value.key)?.id)
useScrollPlaces(workspace, () => props.tabs, visible)
useWorkspaceFocus({
  workspace,
  headers,
  props,
  selected,
  otherSelections,
  compact,
  focusSelected,
})

const neighbors = computed<Extract<MenuEntry, { kind: 'action' }>[]>(() =>
  options.value
    .filter((tab) => tab.key !== props.active)
    .map((tab) => ({
      key: tab.key,
      kind: 'action',
      label: t('workspace.split', { label: tab.name }),
      select: () => change({ kind: 'beside', key: tab.key }),
    })),
)
</script>

<template>
  <div
    ref="workspace"
    class="app-workspace reach-room"
  >
    <div
      v-for="group in groups"
      :key="group.id"
      ref="headers"
      class="workspace-header reach-compact-row reveal-row"
      :style="placement(group.at)"
      :data-group="group.id"
      :data-current-group="isCurrent(group)"
      :data-address-group="hasAddress(group)"
      :data-selected-reader="selectedReader(group)"
      data-workspace-tabs
    >
      <ChoiceStrip
        v-if="group.tabs.length"
        v-slot="{ cut, whole }"
        class="workspace-tabs"
        :chosen="group.index"
        :pinned="group.pinned"
        tabs-only
      >
        <div
          class="workspace-row reach-room"
          :class="{ closable }"
          :style="{ gridTemplateColumns: group.columns }"
        >
          <SegmentedControl
            size="document"
            :tabs="ids"
            :options="group.tabs"
            :label="t('workspace.tabs')"
            :model-value="group.selected ?? active"
            @update:model-value="emit('select', $event)"
          >
            <template #option="{ index: position }">
              <WorkspaceTabLabel
                v-if="group.tabs[position]"
                :tab="group.tabs[position]"
                :side="sideLabel(group.tabs[position].key)"
                :data-workspace-tab="group.tabs[position].key"
                :class="{
                  'moving': moving(group.tabs[position].key),
                  'workspace-current': currentTab(group, position),
                }"
                :data-cut="cut(position)"
                :aria-current="currentTab(group, position)"
              />
            </template>
          </SegmentedControl>
          <template
            v-for="tab in group.tabs"
            :key="tab.key"
          >
            <!-- The pinned tab spans the row to stick, and a long one may give way, so this copy
                 gives the column its width, or the least of it. -->
            <span
              v-if="tab.held"
              class="workspace-tab-room"
              aria-hidden="true"
              :class="{ pinned: tab.pinned }"
              :style="{ gridColumn: tab.column }"
              inert
            >
              <WorkspaceTabLabel :tab="tab" />
            </span>
          </template>
          <template v-if="closable">
            <VButton
              v-for="(tab, position) in group.tabs"
              v-show="whole(position)"
              :key="tab.key"
              v-tooltip.name="t('workspace.close', { label: tab.name })"
              class="workspace-close reach-grow"
              size="inline"
              variant="ghost"
              tabindex="-1"
              :class="{ pinned: tab.pinned }"
              :style="{ gridColumn: tab.closeColumn }"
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
      <div
        v-if="group.selected && (group.tabs.length > 1 || paired)"
        class="reveal"
      >
        <VMenu
          size="compact"
          icon="split"
          :entries="arrangement(group)"
          :label="t('workspace.arrange')"
        />
      </div>
    </div>

    <div
      v-if="tabs.length"
      class="workspace-panes"
      data-workspace-panes
    >
      <AppWorkspacePanel
        v-for="entry in panels"
        :key="entry.key"
        class="workspace-panel"
        :tabindex="paneTabindex"
        :style="panelStyle(entry.key)"
        :data-group="panelGroup(entry.key)"
        :data-key="entry.key"
        :data-workspace-active="ownsKeys(entry.key)"
        :data-workspace-side="positionOf(entry.key)"
        :inert="!visible(entry.key)"
        :tabs="ids"
        :value="entry.key"
        data-workspace-panel
      >
        <slot
          :tab="entry"
          :visible="visible(entry.key)"
        />
      </AppWorkspacePanel>
      <template
        v-for="group in groups"
        :key="group.id"
      >
        <div
          class="workspace-zone"
          :data-workspace-zone="group.id"
          :style="placement(group.body)"
        >
          <WorkspaceDropTargets
            v-if="dropTarget(group) && !compact"
            v-bind="destinations(group.id)"
            :active="dropTarget(group)"
            :landing="landing(group)"
          />
        </div>
      </template>
    </div>
    <slot
      v-else
      name="empty"
    />
    <WorkspaceDivider
      v-for="divider in dividers"
      :key="divider.id"
      :divider="divider"
      :controls="divider.controls"
      :label="divider.label"
      @resize="resize(divider.id, $event)"
    />
    <span
      v-if="preview?.kind === 'order'"
      data-workspace-drop="order"
      class="workspace-insertion"
      aria-hidden="true"
      :style="{
        left: `${preview.left}px`,
        top: `${preview.top}px`,
        width: `${preview.width}px`,
        height: `${preview.height}px`,
      }"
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
      data-drag-ghost
      inert
    />
  </div>
</template>

<style scoped>
.app-workspace {
  --workspace-bar: calc(max(var(--size-control-height), var(--reach-target)) + var(--space-1));

  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.workspace-header {
  position: absolute;
  z-index: 3;
  display: flex;
  align-items: center;
  height: var(--workspace-bar);
  padding: var(--space-1) var(--space-3) 0;
  background: var(--color-navigation);
  container-type: inline-size;

  &[data-current-group='false'] {
    --color-canvas: var(--color-surface-muted);
  }
}

.workspace-current {
  font-weight: 600;

  @media (forced-colors: active) {
    outline: var(--size-focus-ring) dashed HighlightText;
    outline-offset: var(--space-half);
  }
}

.workspace-close {
  grid-row: 1;
  place-self: center end;
  margin-inline-end: var(--space-1);

  /* It rests and holds where its tab does, drawn at that tab's end. */
  &.pinned {
    position: sticky;
    inset-inline-start: 0;
    z-index: 1;
    justify-self: start;
    translate: calc(var(--size-strip-pinned) - var(--size-control-inline) - var(--space-1));
  }
}

/* Clipped rather than hidden: a box that scrolls asks its column for no least width. */
.workspace-tab-room {
  grid-row: 1;
  max-inline-size: var(--size-long-tab);
  padding-inline: var(--space-3) var(--space-document-end);
  font: var(--font-label);
  overflow: clip;
  visibility: hidden;

  &.pinned {
    max-inline-size: var(--size-pinned-tab);
  }
}

.workspace-tabs {
  --space-dialog-inset: 0px;

  flex: 1;
}

.workspace-row {
  /* Use the header's width. Measuring from the strip itself makes its scroll
     arrows shrink the tabs enough to hide the arrows on the next frame. */
  --size-long-tab: min(
    14rem,
    100cqi - 2 * (var(--space-6) + var(--space-8)) - var(--size-scrollbar)
  );
  --long-tab: minmax(auto, max-content);

  /* Every card has a title, and one as long as the strip would leave nothing beside it: on a
     phone half the strip, so the board a card was opened from stays beside it. */
  --card-tab: minmax(min(15.5rem, 50cqi), 20rem);
  --size-pinned-tab: 14rem;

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

/* Its words start where it comes out from under the row's faded start: the end of a name tells
   nobody which tab it is. A share of the cell in its margin keeps it from widening its column. */
.workspace-row [data-cut] {
  margin-inline-start: min(100%, var(--size-strip-cut) + var(--size-strip-fade) - var(--space-3));
  overflow: clip;
}

.workspace-row [data-cut='out'] {
  opacity: 0;
}

.workspace-ghost {
  position: fixed;
  inset: 0 auto auto 0;
  z-index: 90;
  padding-inline: var(--space-3) var(--space-document-end);
  color: var(--color-text);
  font: var(--font-name);
  background: var(--color-surface-active);
  border-radius: var(--radius-control);
  opacity: 0.97;
}

.workspace-panes {
  position: absolute;
  inset: var(--workspace-bar) 0 0;
  background: var(--color-navigation);
  overflow: hidden;
  border-start-start-radius: var(--radius-shell);
}

/* A short pane scrolls as one, with a section rail no taller than that pane.
   Its drop target uses the same bounds even after splitting the workspace. */
.workspace-zone,
.workspace-panel {
  --workspace-group-height: 100dvh;
  --size-workspace-height: calc(var(--workspace-group-height) - var(--workspace-bar));
}

.workspace-panel {
  position: absolute;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding-top: var(--space-1);
  background: var(--color-canvas);
  isolation: isolate;
  overflow: auto;
  container: main workspace / inline-size;

  /* A tab left behind keeps its scroll places and measured rows, and costs the window
     nothing: its content is neither laid out nor painted until it is shown again. Laid out
     with the rest, thirteen open tabs made every step of a drag on the divider a third of a
     second long. A child can set visibility back to visible (Vue Flow does this for measured
     nodes), which skipped content does not paint either. */
  &[inert] {
    pointer-events: none;
    visibility: hidden;
    content-visibility: hidden;
  }
}

.workspace-zone {
  position: absolute;
  pointer-events: none;
}

.workspace-insertion {
  position: fixed;
  z-index: 89;
  border-radius: var(--radius-control);
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>

<style scoped src="@/shared/ui/reveal.css"></style>
