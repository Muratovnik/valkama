<script setup lang="ts">
/**
 * The bar above the work: one row of controls, and a line under it for what the row cannot say.
 *
 * The row reads from which view it is to what is made: the view, the search, the filters, how
 * the view is arranged and kept, and the one primary action at its end.
 *
 * Text, the search's menu and the panel share one filter. Only the panel has a draft, so a
 * sequence of picks writes the address once, on Apply. The filters that are on are not listed
 * here: their number stands on the panel's button, with the way to take them all out.
 *
 * The line under the row is there only while it says something: what the views are narrowed to
 * besides the filter, how much a filtered list lets through where no column or bar of the stage
 * counts it (`countsOnStage`), and what cannot be done here. The counts are always read out.
 */
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TriageCount } from '@/pages/planning/composables/usePlanningCensus.ts'
import type { ViewGrouping } from '@/pages/planning/composables/usePlanningChainScope.ts'
import { useWorkBarLine } from '@/pages/planning/composables/useWorkBarLine.ts'
import PlanningFilterPanel from '@/pages/planning/PlanningFilterPanel.vue'
import PlanningViewMenu from '@/pages/planning/PlanningViewMenu.vue'
import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'

import type { ViewSort } from '@/widgets/work-item-views/utils/workOrder.ts'

import { useWorkFilter } from '@/features/work-filter/useWorkFilter.ts'

import ChainScopeChip from '@/entities/work-item/components/ChainScopeChip.vue'
import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'
import { WORK_COMMANDS } from '@/entities/work-item/utils/workCommands.ts'
import { withoutTokens } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { ChainScope } from '@/shared/api/planningChainApi.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import FacetFilter from '@/shared/ui/FacetFilter.vue'
import FilterTrigger from '@/shared/ui/FilterTrigger.vue'
import ScopeChip from '@/shared/ui/ScopeChip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { useFilterDraft } from '@/shared/ui/useFilterDraft.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** A refresh is in flight. */
  busy: boolean
  /** The states the workflow has, by category, for the filter menu. */
  categories: readonly NonNullable<WorkItemBrief['state']>['category'][]
  /** The chain the board or the list is narrowed to; the graph names its own. */
  chain: { reference: string; scope: ChainScope } | null
  /** The space's own work; `elsewhere`, the cards of other spaces that name its project. */
  counts: {
    elsewhere: number
    matchedClosed: number
    matchedOpen: number
    open: number
    total: number
    triage?: TriageCount | null
  }
  /** The view on the stage says how much work there is itself. */
  countsOnStage: boolean
  /** The filter differs from the empty one. */
  filtered: boolean
  /** How the view on the stage is grouped; null for a view with no grouping. */
  grouping: ViewGrouping | null
  /** The work the counts count, whose labels and holders the filter offers. */
  items: readonly WorkItemBrief[]
  /** The layout and full filter a saved view keeps. */
  routeState: Record<string, string | number | boolean> | undefined
  /** The address holds the whole filter. */
  stored: boolean
  view: PlanningViewMode
  /** The planning space the views are saved in. */
  viewPlace: string
  writable: boolean
  /** Which store can be written is not read yet, so the bar claims neither answer. */
  accessPending?: boolean
  creating?: boolean
  /** The groupings the view on the stage offers: the board's unless it says. */
  groupings?: readonly ViewGrouping[]
  /** The one project the address narrows the space to: its id, and its name once it is read. */
  narrowed?: { id: string; name: string }
  /** The space is being read, so the bar has nothing to count yet and says no number. */
  reading?: boolean
  returnLabel?: string
  revealTarget?: string
  /** The order the view on the stage draws in; null for a view with none. */
  sort?: ViewSort | null
}>()

const emit = defineEmits<{
  'create': []
  'exit-chain': []
  'exit-project': []
  /** Search every project for the filter's text, from the last row of its menu. */
  'find': [text: string]
  'group': [grouping: ViewGrouping]
  'return': []
  'reveal': []
  'sort': [sort: ViewSort]
  /** A saved view chosen, with its layout and full filter. */
  'state': [state: Record<string, string | number | boolean>]
  'view': [mode: PlanningViewMode]
}>()

const filter = defineModel<WorkFilter>('filter', { required: true })

const { t } = useI18n()

const creatingMark = computed(() => props.creating || undefined)
const createSign = computed(() => (props.creating ? '…' : '+'))
const createLabel = computed(() =>
  t(props.creating ? 'workCommands.openingForm' : WORK_COMMANDS.create.label),
)
const createHint = computed(() =>
  props.creating
    ? createLabel.value
    : t('workCommands.createHint', { key: WORK_COMMANDS.create.keys[0] }),
)

/**
 * `aria-busy` while a refresh is in flight, and absent otherwise.
 *
 * Absent rather than `false`: the counts are not busy between refreshes, and
 * `aria-busy="false"` is a claim about a state the row is not in.
 */
const countsBusy = computed(() => (props.busy || props.reading ? true : undefined))

/** The facts of the line under the row (`useWorkBarLine`). */
const {
  closed: closedText,
  counts: countsText,
  elsewhere: elsewhereText,
} = useWorkBarLine(
  () => props,
  () => filter.value.closed,
)
/** The counts are drawn over a view that shows none, once a filter lets a part of it through. */
const showsCounts = computed(() => props.filtered && !props.countsOnStage)
const reveals = computed(() => props.filtered && !props.reading && Boolean(props.revealTarget))
/** Nothing on the line but counts that are only read out. Absent rather than false: the styles
 *  ask for the attribute alone. */
const quietLine = computed(
  () =>
    (!showsCounts.value &&
      !reveals.value &&
      !props.chain &&
      !props.narrowed &&
      !props.returnLabel &&
      props.stored &&
      (props.writable || Boolean(props.accessPending))) ||
    undefined,
)
const closedFirst = computed(() => closedText.value && !props.counts.matchedOpen)
/** The space the line breaks at between two facts with no separator; markup drops a bare one. */
const BETWEEN = ' '

/** The filter on the shared field (`useWorkFilter`). */
const work = useWorkFilter({
  categories: () => props.categories,
  filter,
  items: () => props.items,
  reading: () => props.reading,
})
const { field: fieldWords, text: filterText } = work
const field = useTemplateRef<{ takeFocus: () => void }>('field')
function focusField() {
  field.value?.takeFocus()
}
const {
  open: panelOpen,
  dirty,
  draft,
  apply,
  cancel,
} = useFilterDraft(
  () => filter.value,
  () => JSON.stringify(['planning', props.viewPlace, props.narrowed?.id]),
  (next) => {
    filter.value = next
  },
)

const ownDays = () => filter.value.closed?.period === 'custom'
/** A value of the search's menu. Days of the reader's own are set in the panel, which opens. */
async function pick(...args: Parameters<typeof work.pick>) {
  const was = ownDays()
  work.pick(...args)
  // The host keeps the filter in the address, and hands it back a turn later.
  await nextTick()
  if (!was && ownDays()) panelOpen.value = true
}
defineExpose({ focusField, panelOpen })
</script>

<template>
  <header class="workspace-head">
    <div class="workspace-tools">
      <PlanningViewMenu
        :grouping="grouping"
        :groupings="groupings"
        :place="viewPlace"
        :sort="sort ?? null"
        :state="routeState"
        :view="view"
        @group="(value) => emit('group', value)"
        @sort="(value) => emit('sort', value)"
        @state="(state) => emit('state', state)"
        @view="(mode) => emit('view', mode)"
      >
        <FacetFilter
          ref="field"
          v-model:text="filterText"
          class="workspace-filter"
          :chips="0"
          :clear-label="fieldWords.clearLabel"
          :label="fieldWords.label"
          :menu-label="fieldWords.menuLabel"
          :placeholder="fieldWords.placeholder"
          :short-placeholder="fieldWords.shortPlaceholder"
          :source="work.source"
          :words="fieldWords.words"
          explicit-menu
          @choose="work.choose"
          @find="(text) => emit('find', text)"
          @pick="pick"
        >
          <template #value="{ option }">
            <FacetChoiceMark
              v-if="option.mark"
              :mark="option.mark"
            />
            <template v-else>{{ option.text }}</template>
          </template>
        </FacetFilter>
        <FilterTrigger
          v-model:open="panelOpen"
          class="workspace-filters"
          :count="work.count.value"
          :dirty="dirty"
          @clear="filter = withoutTokens(filter)"
        />
      </PlanningViewMenu>
      <VButton
        v-if="writable || accessPending"
        v-tooltip.detail="createHint"
        class="workspace-action"
        variant="primary"
        :class="{ 'workspace-action-awaited': !writable }"
        :aria-disabled="creatingMark"
        :aria-busy="creatingMark"
        reach
        @click="!creating && emit('create')"
      >
        <span aria-hidden="true">{{ createSign }}</span><span class="workspace-action-text">{{
          createLabel
        }}</span>
      </VButton>
    </div>
    <div
      class="workspace-status"
      :data-quiet="quietLine"
    >
      <VButton
        v-if="returnLabel"
        class="workspace-return"
        size="compact"
        variant="ghost"
        @click="emit('return')"
        >{{ returnLabel }}</VButton
      >
      <ChainScopeChip
        v-if="chain"
        class="workspace-chip"
        :chain="chain"
        :count="counts.total"
        @exit="emit('exit-chain')"
      />
      <ScopeChip
        v-if="narrowed"
        class="workspace-chip"
        :label="t('workItem.filter.narrowed', { project: narrowed.name })"
        :exit-label="t('workItem.filter.leaveProject', { project: narrowed.name })"
        @exit="emit('exit-project')"
      />
      <p
        class="workspace-figures"
        role="status"
        :class="{ 'visually-hidden': !showsCounts }"
        :aria-busy="countsBusy"
      >
        <template v-if="closedFirst"
          ><span class="workspace-closed workspace-fact">{{ closedText }}</span> · </template
        ><span
          v-if="!reading"
          class="workspace-fact"
          >{{ countsText }}</span
        ><template v-if="!reading && elsewhereText"
          >{{ BETWEEN }}<span class="workspace-fact">{{ elsewhereText }}</span></template
        ><span
          v-if="closedText && !closedFirst"
          class="workspace-closed"
        >
          · <span class="workspace-fact">{{ closedText }}</span></span
        >
      </p>
      <VButton
        v-if="reveals"
        v-tooltip.name="{
          text: t('workItem.revealCard', { state: revealTarget }),
          clipped: true,
        }"
        size="compact"
        variant="ghost"
        class="workspace-reveal"
        :aria-description="t('workItem.revealFirst')"
        reach
        data-hint-jump
        @click="emit('reveal')"
      >
        <VIcon
          class="workspace-locate"
          name="locate"
          :size="16"
        />
        <span class="workspace-location">{{
          t('workItem.revealCard', { state: revealTarget })
        }}</span>
      </VButton>
      <p
        v-if="!stored"
        class="workspace-left-out"
      >
        {{ t('workItem.filter.incomplete') }}
      </p>
      <p
        v-if="!writable && !accessPending"
        class="workspace-note"
        role="status"
        data-state="unavailable"
      >
        <VIcon
          name="info"
          class="workspace-note-icon"
          :size="16"
        />{{ t('platform.coreWrites.primaryOwnerRequired') }}
      </p>
    </div>
  </header>
  <PlanningFilterPanel
    v-model:open="panelOpen"
    v-model:filter="draft"
    :items="items"
    :categories="categories"
    :reading="reading"
    @apply="apply"
    @cancel="cancel"
  />
</template>

<style scoped>
/* One grammar across every module: what is looked for on the left, where the eye
   starts, and the one primary action on the right. */
.workspace-head {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

/* One row of one height that never wraps where it has room: the search field
   gives up width before anything else does. The search's menu hangs from this row and not from
   the line under it, which comes and goes as values are picked and would carry the menu along. */
.workspace-tools {
  position: relative;
  display: flex;
  gap: var(--space-3);
  align-items: center;
  min-width: 0;
  min-height: var(--size-control-height);

  .workspace-filter {
    position: static;
    grid-area: search;
  }
}

.workspace-filters {
  grid-area: filters;
}

.workspace-action {
  grid-area: action;
  min-height: var(--size-control-height);
  margin-inline-start: auto;
}

/* Holds its place, out of reach, until the store says whether it can be written. */
.workspace-action-awaited {
  visibility: hidden;
}

/* What the views are narrowed to besides the filter, how much a filtered list lets through, and
   what cannot be done here, each a line of its own text. */
.workspace-status {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  min-width: 0;
  min-height: var(--size-control-height);

  /* With nothing to show the line gives its room, and the gap over it, to the work. */
  &[data-quiet] {
    min-height: 0;
    margin-block-start: calc(-1 * var(--space-3));
  }
}

.workspace-chip {
  max-width: 100%;
}

/* The facts as one line of words. A line tall while the space is read and there is no fact yet,
   so the bar does not move when one arrives. */
.workspace-figures {
  min-width: 0;
  min-block-size: 1lh;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
}

/* A fact never breaks inside itself: «319 открытых из 1267» wrapped mid-number
   at 390. The line breaks between facts, and a separator rides on the start of the
   fact after it. */
.workspace-fact {
  white-space: nowrap;
}

.workspace-reveal {
  max-width: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
}

.workspace-locate {
  display: none;
}

.workspace-left-out {
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
}

.workspace-note {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  max-width: 54ch;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);

  .workspace-note-icon {
    margin-top: var(--space-hair);
  }
}

/* Leave room for the filter when the action would crowd it. */
@container workspace (width <= 700px) {
  /* The action is its sign alone here, so it reaches as an icon button does (`reach`). */
  .workspace-action-text {
    position: absolute;
    width: 1px;
    height: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

/* The view, the field and the action share the first row, in the order they have on a wide one,
   and the filters and the icons (`PlanningViewMenu`) the next: beside them all the field had no
   room for a reference. Tab walks the two rows as they stand (`reading-flow`): in the order of
   the markup it went from the second row back up to the action. */
@container workspace (width <= 624px) {
  .workspace-tools {
    display: grid;
    reading-flow: grid-rows;
    grid-template-areas:
      'view view search action'
      'filters arrange arrange arrange';
    grid-template-columns: auto auto minmax(0, 1fr) auto;
    gap: var(--space-2);
  }

  .workspace-chip,
  .workspace-left-out,
  .workspace-note {
    flex: 1 1 100%;
  }
}

/* Keep the reference legible when the clear button joins it. The controls keep
   their full hit areas. Only the space inside the selector and the field changes. */
@container workspace (width <= 420px) {
  .workspace-tools {
    --space-compact-button-inset: var(--space-2);
    --space-text-input-inline: var(--space-2);
  }

  .workspace-fact {
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .workspace-locate {
    display: block;
  }

  .workspace-location {
    position: absolute;
    width: 1px;
    height: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
</style>
