<script setup lang="ts">
/**
 * data-workspace-view identifies the switch between board, list and graph. The
 * grouping, sort and saved views have their own controls so changing the layout
 * cannot be mistaken for filtering the work.
 *
 * The graph has no grouping or sort. A list column chosen from its header stays
 * available in the sort menu for as long as it defines the order.
 *
 * The bar's search and filters stand in the default slot, between which view it is and how it is
 * arranged.
 *
 * A saved view keeps the address options and the full filter under a name. Choosing one
 * restores that state. Among equal views the one most recently chosen or saved is checked. Saving
 * asks for a name in a small dialog; the view checked can be deleted, and the notice that says so
 * brings it back.
 *
 * The menu names obsolete views once after removing them. It keeps views with a
 * malformed chain or branch reference so the owner can save over the same name,
 * but does not open them as a wider view.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ViewGrouping } from '@/pages/planning/composables/usePlanningChainScope.ts'
import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'
import { graphView } from '@/pages/planning/utils/graphView.ts'
import { keepsSavedView, readsSavedView } from '@/pages/planning/utils/savedViewReads.ts'

import { LIST_COLUMNS } from '@/widgets/work-item-views/utils/listColumns.ts'
import {
  directionLabel,
  firstDirection,
  MENU_SORTS,
} from '@/widgets/work-item-views/utils/workOrder.ts'
import type { ViewSort, ViewSortKey } from '@/widgets/work-item-views/utils/workOrder.ts'

import SaveViewDialog from '@/features/saved-views/SaveViewDialog.vue'
import { useSavedViews } from '@/features/saved-views/useSavedViews.ts'

import type { ViewState } from '@/shared/lib/savedViews.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = withDefaults(
  defineProps<{
    /** How the view on the stage is grouped; null for a view with no grouping. */
    grouping: ViewGrouping | null
    /** Where views are saved: one planning space. */
    place: string
    /** The module's layout and full filter. */
    state: ViewState | undefined
    view: PlanningViewMode
    /** The groupings the view on the stage offers: the board's unless it says. */
    groupings?: readonly ViewGrouping[]
    /** The order of the view on the stage; null for a view with none. */
    sort?: ViewSort | null
  }>(),
  { groupings: () => ['none', 'goal'], sort: null },
)

const emit = defineEmits<{
  group: [grouping: ViewGrouping]
  sort: [sort: ViewSort]
  /** The layout and full filter of the chosen view. */
  state: [state: ViewState]
  view: [mode: PlanningViewMode]
}>()

const { t } = useI18n()
const sayUndoable = useUndoNotice()

const MODES: readonly PlanningViewMode[] = ['kanban', 'list', 'graph']
const modeLabel = (view: PlanningViewMode) => t(`workItem.view.${view}`)
const current = computed(() => modeLabel(props.view))

function chooseView(value: string) {
  const view = MODES.find((mode) => mode === value)
  if (view && view !== props.view) emit('view', view)
}

const saved = useSavedViews(
  () => props.place,
  () => props.state,
  keepsSavedView,
)
const naming = ref(false)

const GROUPING_WORDS: Record<ViewGrouping, string> = {
  goal: 'workItem.viewMenu.groupGoal',
  none: 'workItem.viewMenu.groupNone',
  project: 'workItem.viewMenu.groupProject',
  stage: 'workItem.viewMenu.groupStage',
}

/** The menu label for a built-in order or a list column selected from its header. */
function sortWord(key: ViewSortKey): string {
  if (MENU_SORTS.includes(key)) return t(`workItem.viewMenu.sortBy.${key}`)
  const column = LIST_COLUMNS.find((entry) => entry.key === key)
  return column ? t(column.label) : key
}

const sortKeys = computed(() => {
  const key = props.sort?.key
  return key && !MENU_SORTS.includes(key) ? [...MENU_SORTS, key] : MENU_SORTS
})
/** The order and its direction in one menu, as the grouping beside it is a menu. */
const sorts = computed<MenuEntry[]>(() => {
  const { sort } = props
  if (!sort) return []
  const first = firstDirection(sort.key)
  return [
    {
      kind: 'choice',
      key: 'order',
      label: t('workItem.viewMenu.orderField'),
      value: sort.key,
      options: sortKeys.value.map((key) => ({ value: key, label: sortWord(key) })),
      select: (value) => {
        const key = sortKeys.value.find((option) => option === value)
        if (key && key !== sort.key) emit('sort', { key, descending: firstDirection(key) })
      },
    },
    {
      kind: 'choice',
      key: 'direction',
      label: t('workItem.viewMenu.direction'),
      value: String(sort.descending),
      options: [first, !first].map((descending) => ({
        value: String(descending),
        label: t(directionLabel(sort.key, descending)),
      })),
      select: (value) => {
        const descending = value === 'true'
        if (descending !== sort.descending) emit('sort', { key: sort.key, descending })
      },
    },
  ]
})

function apply(name: string) {
  const state = saved.choose(name)
  if (state) emit('state', state)
}

function save(name: string) {
  saved.save(name)
  naming.value = false
}

const modes = computed<MenuEntry[]>(() => [
  {
    kind: 'choice',
    key: 'mode',
    label: t('workItem.viewLabel'),
    value: props.view,
    options: MODES.map((value) => ({ value, label: modeLabel(value) })),
    select: chooseView,
  },
])
const groups = computed<MenuEntry[]>(() => {
  if (props.grouping === null) return []
  return [
    {
      kind: 'choice',
      key: 'grouping',
      label: t('workItem.viewMenu.grouping'),
      value: props.grouping,
      options: props.groupings.map((value) => ({ value, label: t(GROUPING_WORDS[value]) })),
      select: (value) => {
        const grouping = props.groupings.find((option) => option === value)
        if (grouping) emit('group', grouping)
      },
    },
  ]
})
const sortLabel = computed(() =>
  props.sort ? t('workItem.viewMenu.changeOrder', { order: sortWord(props.sort.key) }) : '',
)

const savedEntries = computed<MenuEntry[]>(() => {
  const names: string[] = []
  const unavailable: string[] = []
  for (const view of saved.views.value) {
    const group = readsSavedView(view.state) ? names : unavailable
    group.push(view.name)
  }
  const active = saved.active.value
  const dropped = saved.dropped.value
  const quoted = (list: readonly string[]) =>
    list.map((name) => t('workItem.viewMenu.droppedName', { name })).join(', ')
  const messages = []
  if (dropped.length)
    messages.push(t('workItem.viewMenu.dropped', { names: quoted(dropped) }, dropped.length))
  if (unavailable.length)
    messages.push(t('workItem.viewMenu.unavailable', { names: quoted(unavailable) }))
  return [
    ...(messages.length
      ? [{ kind: 'note' as const, key: 'dropped', label: messages.join(' ') }]
      : []),
    ...(names.length
      ? [
          {
            kind: 'choice' as const,
            key: 'views',
            label: t('workItem.viewMenu.saved'),
            value: active ?? '',
            options: names.map((name) => ({ value: name, label: name })),
            select: apply,
          },
        ]
      : []),
    {
      kind: 'action',
      key: 'save',
      label: t('workItem.viewMenu.save'),
      icon: 'plus',
      // The dialog takes focus from the menu's button and gives it back there (`VMenu`).
      opens: true,
      select: () => {
        naming.value = true
      },
    },
    ...(active === null
      ? []
      : [
          {
            kind: 'action' as const,
            key: 'delete',
            label: t('workItem.viewMenu.delete', { name: active }),
            icon: 'close',
            select: () => {
              const restore = saved.remove(active)
              sayUndoable(t('workItem.viewMenu.deleted', { name: active }), restore)
            },
          },
        ]),
  ]
})
const taken = computed(() => saved.views.value.map((view) => view.name))
</script>

<template>
  <span class="view-mode">
    <VMenu
      size="compact"
      align="start"
      :label="t('workItem.viewMenu.label')"
      :entries="modes"
    >
      <template #trigger>
        <VButton
          v-tooltip.detail="t('workItem.viewMenu.hint')"
          size="compact"
          :aria-label="t('workItem.viewMenu.current', { view: current })"
          :data-workspace-view="view"
          @focusin="graphView.prefetch"
          @pointerenter="graphView.prefetch"
        >
          {{ current }}
          <VIcon
            class="view-chevron"
            name="chevron-down"
            :size="16"
          />
        </VButton>
      </template>
    </VMenu>
  </span>
  <slot />
  <div class="view-controls reach-compact-row">
    <VMenu
      v-if="groups.length"
      size="compact"
      align="start"
      icon="grouping"
      :label="t('workItem.viewMenu.grouping')"
      :entries="groups"
    />
    <VMenu
      v-if="sorts.length"
      size="compact"
      align="start"
      icon="sort"
      :label="sortLabel"
      :entries="sorts"
    />
    <VMenu
      size="compact"
      align="start"
      icon="bookmark"
      :label="t('workItem.viewMenu.saved')"
      :entries="savedEntries"
      @close="saved.acknowledge"
    />
  </div>
  <SaveViewDialog
    :open="naming"
    :taken="taken"
    @close="naming = false"
    @save="save"
  />
</template>

<style scoped>
/* The areas are the bar's (`PlanningWorkspaceBar`), which stands in two rows where it is narrow. */
.view-mode {
  flex: none;
  grid-area: view;
}

.view-controls {
  display: flex;
  flex: none;
  grid-area: arrange;
  align-items: center;

  /* The icons are a group of their own, a step further from the filters and the action. */
  margin-inline: var(--space-2);
}

/* The middle one of three needs its clearance on both sides (`reach.css`). */
.view-controls.reach-compact-row {
  gap: calc(var(--space-reach-gap) + var(--space-reach-clearance));
}

/* Leave the full name and each icon's touch target beside the filters. */
@container workspace (width < 380px) {
  .view-chevron {
    display: none;
  }
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
