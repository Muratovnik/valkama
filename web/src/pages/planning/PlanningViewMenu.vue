<script setup lang="ts">
/**
 * data-workspace-view identifies the switch between board, list and graph. The
 * grouping, sort and saved views have their own controls so changing the layout
 * cannot be mistaken for filtering the work.
 *
 * The graph has no grouping or sort. A list column chosen from its header stays
 * available in the sort dialog for as long as it defines the order.
 *
 * A saved view keeps the address options and the full filter under a name. Choosing one
 * restores that state. Among equal views the one most recently chosen or saved is checked. Saving
 * asks for a name in a small dialog; the view checked can be deleted.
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
import { firstDirection } from '@/widgets/work-item-views/utils/workOrder.ts'
import type { ViewSort, ViewSortKey } from '@/widgets/work-item-views/utils/workOrder.ts'

import SaveViewDialog from '@/features/saved-views/SaveViewDialog.vue'
import { useSavedViews } from '@/features/saved-views/useSavedViews.ts'

import type { ViewState } from '@/shared/lib/savedViews.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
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
const sorting = ref(false)

const GROUPING_WORDS: Record<ViewGrouping, string> = {
  goal: 'workItem.viewMenu.groupGoal',
  none: 'workItem.viewMenu.groupNone',
  project: 'workItem.viewMenu.groupProject',
  stage: 'workItem.viewMenu.groupStage',
}

/** The orders the menu offers, each from the end its key reads first (`firstDirection`). */
const SORTS: readonly ViewSortKey[] = ['queue', 'waiting', 'updated', 'created', 'priority']
const MENU_SORTS: ReadonlySet<string> = new Set(SORTS)

/** The menu label for a built-in order or a list column selected from its header. */
function sortWord(key: ViewSortKey): string {
  if (MENU_SORTS.has(key)) return t(`workItem.viewMenu.sortBy.${key}`)
  const column = LIST_COLUMNS.find((entry) => entry.key === key)
  return column ? t(column.label) : key
}

/** What comes first, which is what a direction says: «Newest first». */
function directionWord(key: ViewSortKey, descending: boolean): string {
  const which = MENU_SORTS.has(key) ? key : 'other'
  return t(`workItem.viewMenu.${descending ? 'descending' : 'ascending'}.${which}`)
}

const sortKeys = computed(() => {
  const key = props.sort?.key
  return key && !MENU_SORTS.has(key) ? [...SORTS, key] : SORTS
})
const orders = computed(() => sortKeys.value.map((key) => ({ value: key, label: sortWord(key) })))
const directions = computed(() => {
  const sort = props.sort
  if (!sort) return []
  const first = firstDirection(sort.key)
  return [first, !first].map((descending) => ({
    value: String(descending),
    label: directionWord(sort.key, descending),
  }))
})

function chooseOrder(value: string) {
  const sort = props.sort
  const key = sortKeys.value.find((option) => option === value)
  if (sort && key && key !== sort.key) emit('sort', { key, descending: firstDirection(key) })
}

function chooseDirection(value: string) {
  if (props.sort) emit('sort', { key: props.sort.key, descending: value === 'true' })
}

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
            select: () => saved.remove(active),
          },
        ]),
  ]
})
const taken = computed(() => saved.views.value.map((view) => view.name))
</script>

<template>
  <div class="view-controls reach-compact-row">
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
    <VMenu
      v-if="groups.length"
      size="compact"
      align="start"
      icon="grouping"
      :label="t('workItem.viewMenu.grouping')"
      :entries="groups"
    />
    <VButton
      v-if="sort"
      v-tooltip.name="sortLabel"
      class="view-sort-trigger"
      size="compact"
      variant="ghost"
      aria-haspopup="dialog"
      :aria-label="sortLabel"
      icon
      @click="sorting = true"
    >
      <VIcon
        name="sort"
        :size="16"
      />
    </VButton>
    <VMenu
      size="compact"
      align="start"
      icon="bookmark"
      :label="t('workItem.viewMenu.saved')"
      :entries="savedEntries"
      @close="saved.acknowledge"
    />
  </div>
  <DialogFrame
    v-if="sort"
    :open="sorting"
    :title="t('workItem.viewMenu.sorting')"
    :close-label="t('workItem.viewMenu.closeOrdering')"
    :as-form="false"
    @close="sorting = false"
  >
    <div class="view-sort-fields">
      <div class="view-sort-field">
        <span>{{ t('workItem.viewMenu.orderField') }}</span>
        <ChoiceSelect
          :label="t('workItem.viewMenu.orderField')"
          :model-value="sort.key"
          :options="orders"
          @update:model-value="chooseOrder"
        />
      </div>
      <div class="view-sort-field">
        <span>{{ t('workItem.viewMenu.direction') }}</span>
        <ChoiceSelect
          :label="t('workItem.viewMenu.direction')"
          :model-value="String(sort.descending)"
          :options="directions"
          @update:model-value="chooseDirection"
        />
      </div>
    </div>
  </DialogFrame>
  <SaveViewDialog
    :open="naming"
    :taken="taken"
    @close="naming = false"
    @save="save"
  />
</template>

<style scoped>
.view-controls {
  display: flex;
  flex: none;
  align-items: center;
}

/* At exactly 44px between centres the next icon caught the last half-pixel of
   a tap. Leave clearance on both sides of Sort, the middle of the three icons. */
.view-sort-trigger {
  margin-inline: var(--space-1);
}

/* Leave the full name and each icon's touch target beside the space picker. */
@container workspace (width < 380px) {
  .view-chevron {
    display: none;
  }
}

.view-sort-fields,
.view-sort-field {
  display: grid;
}

.view-sort-fields {
  gap: var(--space-4);
}

.view-sort-field {
  gap: var(--space-label-value);
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
