<script setup lang="ts">
/**
 * The bar above the work: one row of controls, and a line of state under it.
 *
 * The row reads from what is looked for to what is made: the search, the view, the filters, how
 * the view is arranged and kept, and the one primary action at its end.
 *
 * Text, applied conditions and the panel share one filter. Only the panel
 * has a draft, so a sequence of picks writes the address once, on Apply.
 *
 * The line under it answers the filter: how much of the open work it lets
 * through, with the way back out of it, and what the views are narrowed to. The held
 * count rides its condition in the filter's menu. Over a stage that says the counts itself,
 * which a board does in its columns and a graph on its bar (`countsOnStage`), the line takes no
 * room until something narrows the work (`data-quiet`) and is read out alone.
 */
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TriageCount } from '@/pages/planning/composables/usePlanningCensus.ts'
import type { ViewGrouping } from '@/pages/planning/composables/usePlanningChainScope.ts'
import { useWorkBarLine } from '@/pages/planning/composables/useWorkBarLine.ts'
import PlanningClosedDays from '@/pages/planning/PlanningClosedDays.vue'
import PlanningFilterPanel from '@/pages/planning/PlanningFilterPanel.vue'
import PlanningViewMenu from '@/pages/planning/PlanningViewMenu.vue'
import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'

import type { ViewSort } from '@/widgets/work-item-views/utils/workOrder.ts'

import { useWorkFilter } from '@/features/work-filter/useWorkFilter.ts'

import ChainScopeChip from '@/entities/work-item/components/ChainScopeChip.vue'
import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'
import { WORK_COMMANDS } from '@/entities/work-item/utils/workCommands.ts'
import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { ChainScope } from '@/shared/api/planningChainApi.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import FacetFilter from '@/shared/ui/FacetFilter.vue'
import FacetFilterChips from '@/shared/ui/FacetFilterChips.vue'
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
    held: number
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
  restored?: boolean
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
/** The held condition's count, which a space still being read does not have. */
const heldCount = computed(() => (props.reading ? null : props.counts.held))

/** The facts of the line under the row (`useWorkBarLine`). */
const {
  closed: closedText,
  counts: countsText,
  elsewhere: elsewhereText,
} = useWorkBarLine(
  () => props,
  () => filter.value.closed,
)
const quietCounts = computed(
  () =>
    props.countsOnStage && !props.filtered && !props.restored && !props.chain && !props.narrowed,
)
/** Nothing on the line but counts that are only read out. Absent rather than false: the styles
 *  ask for the attribute alone. */
const quietLine = computed(
  () =>
    (quietCounts.value &&
      !props.returnLabel &&
      props.stored &&
      (props.writable || Boolean(props.accessPending))) ||
    undefined,
)
const closedFirst = computed(() => closedText.value && !props.counts.matchedOpen)
/** The space the line breaks at between two facts with no separator; markup drops a bare one. */
const BETWEEN = ' '

/** The filter on the shared field and chips (`useWorkFilter`). */
const work = useWorkFilter({
  categories: () => props.categories,
  filter,
  held: () => heldCount.value,
  items: () => props.items,
})
const { field: fieldWords, text: filterText } = work
/** Where focus goes when the last chip on the narrow line is taken out. */
const field = useTemplateRef<{ takeFocus: () => void }>('field')
function focusField() {
  field.value?.takeFocus()
}
const resetDescription = computed(() =>
  props.restored ? undefined : t('workItem.filter.resetAll'),
)
const resetLabel = computed(() =>
  t(props.restored ? 'workItem.filter.resetView' : 'workItem.filter.reset'),
)
/** Reset takes the button that did it away, so the caret goes to the field. */
function reset() {
  if (props.restored) emit('state', {})
  else filter.value = EMPTY_WORK_FILTER
  focusField()
}
const chips = useTemplateRef<{ focusLast: () => boolean }>('chips')
function focusChips() {
  chips.value?.focusLast()
}
const conditions = useTemplateRef<HTMLElement>('conditions')
async function pick(...args: Parameters<typeof work.pick>) {
  const previous = filter.value.closed?.period
  work.pick(...args)
  await nextTick()
  if (previous !== 'custom' && filter.value.closed?.period === 'custom') {
    placeFocus(conditions.value?.querySelector<HTMLInputElement>('input[type="date"]'))
  }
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
defineExpose({ focusField, panelOpen })
</script>

<template>
  <header class="workspace-head">
    <div class="workspace-tools">
      <FacetFilter
        ref="field"
        v-model:text="filterText"
        class="workspace-filter"
        :chips="work.count.value"
        :clear-label="fieldWords.clearLabel"
        :label="fieldWords.label"
        :menu-label="fieldWords.menuLabel"
        :placeholder="fieldWords.placeholder"
        :short-placeholder="fieldWords.shortPlaceholder"
        :source="work.source"
        :words="fieldWords.words"
        explicit-menu
        @chips="focusChips"
        @choose="work.choose"
        @find="(text) => emit('find', text)"
        @pick="pick"
        @remove-last="work.removeLast"
      >
        <template #value="{ option }">
          <FacetChoiceMark
            v-if="option.mark"
            :mark="option.mark"
          />
          <template v-else>{{ option.text }}</template>
        </template>
      </FacetFilter>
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
        <FilterTrigger
          v-model:open="panelOpen"
          :dirty="dirty"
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
      <div
        ref="conditions"
        class="workspace-chips"
      >
        <span
          v-if="work.labelSummary.value"
          class="label-summary"
          >{{ work.labelSummary.value }}</span
        >
        <FacetFilterChips
          ref="chips"
          :aria-description="work.labelSummary.value"
          :chips="work.chips.value"
          :label="t('workItem.filter.tokens')"
          bounded
          @leave="focusField"
          @negate="work.negate"
          @remove="work.remove"
        />
        <PlanningClosedDays v-model:filter="filter" />
      </div>
      <p
        class="workspace-figures"
        role="status"
        :class="{ 'visually-hidden': quietCounts }"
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
        ><template v-if="filtered && !reading && revealTarget">
          <VButton
            v-tooltip.name="{
              text: t('workItem.revealCard', { state: revealTarget }),
              clipped: true,
            }"
            size="compact"
            variant="ghost"
            class="workspace-match-action workspace-reveal"
            :aria-description="t('workItem.revealFirst')"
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
          </VButton></template
        ><template v-if="filtered || restored"
          >{{ BETWEEN
          }}<VButton
            size="compact"
            variant="ghost"
            class="workspace-match-action workspace-reset"
            :aria-description="resetDescription"
            @click="reset"
            >{{ resetLabel }}</VButton
          ></template
        >
      </p>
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
    :held="heldCount"
    @apply="apply"
    @cancel="cancel"
  />
</template>

<style scoped>
/* One grammar across every module: what is looked for on the left, where the eye
   starts, and the one primary action on the right. The head is the anchor for the menu below the filters. */
.workspace-head {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

/* One row of one height that never wraps where it has room: the filter field
   gives up width before anything else does. */
.workspace-tools {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  min-height: var(--size-control-height);

  .workspace-filter {
    position: static;
  }
}

.workspace-action {
  min-height: var(--size-control-height);
  margin-inline-start: auto;
}

/* Holds its place, out of reach, until the store says whether it can be written. */
.workspace-action-awaited {
  visibility: hidden;
}

/* What the views are narrowed to, what the filter lets through and the way out of it, each a
   line of its own text. */
.workspace-status {
  /* As tall as the reset beside the counts, so the work does not move as the counts change. */
  --size-status-line: var(--size-control-height);

  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  min-width: 0;
  min-height: var(--size-status-line);

  /* With nothing to show the line gives its room, and the gap over it, to the work. */
  &[data-quiet] {
    min-height: 0;
    margin-block-start: calc(-1 * var(--space-2));
  }
}

/* The values of the filter's menu hang from the head: the first one picked draws the line, and
   the next press has to find the same value under it. */
.workspace-head:has(.workspace-filter[data-facet-values]) .workspace-status[data-quiet] {
  min-height: var(--size-status-line);
  margin-block-start: 0;
}

.workspace-chip {
  max-width: 100%;
}

/* The picked facets, first on the line they explain, and the days of «Closed in a period» of the
   reader's own after them; gone with the last one. */
.workspace-chips {
  display: flex;

  /* A longer operator changes the words after it. Let the chips use the free space
     so the first toggle stays under the pointer while the counts stay at the end. */
  flex-grow: 1;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  min-width: 0;

  &:empty {
    display: none;
  }
}

.label-summary {
  flex-basis: 100%;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* The facts and the way out of the filter, as one line of words at the end of the row. A line
   tall while the space is read and there is no fact yet, so the bar does not move when one
   arrives. */
.workspace-figures {
  min-width: 0;
  min-block-size: 1lh;
  margin: 0;
  margin-inline-start: auto;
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

/* The icon and label have different baselines. Align their targets to the
   count so the board stays put as soon as the first match appears. */
.workspace-match-action {
  vertical-align: middle;
}

.workspace-reveal {
  max-width: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
}

/* A control on its own ground needs room from the fact before it, not a dot. */
.workspace-reveal,
.workspace-reset {
  margin-inline-start: var(--space-2);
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

/* The field and the action share the first row and the view's controls take the next one
   whole (`PlanningViewMenu`): beside them the field had no room for a reference. */
@container workspace (width <= 624px) {
  .workspace-tools {
    flex-wrap: wrap;
  }

  .workspace-action {
    order: 1;
    margin-inline-start: 0;
  }

  /* The line starts where the rows over it do, and the chain and the picked facets each take
     a line of their own over the counts. */
  .workspace-figures {
    flex: 1 1 min-content;
    align-content: center;
    min-block-size: var(--size-status-line);
    margin-inline-start: 0;
  }

  .workspace-chip,
  .workspace-chips,
  .workspace-left-out,
  .workspace-note {
    flex: 1 1 100%;
  }

  /* Reserve the first chip's row so the next tap still hits the same choice. */
  .workspace-head:has(.workspace-filter[data-facet-values]) {
    .workspace-chips:empty {
      display: flex;
      min-block-size: var(--size-control-target);
    }

    /* And the counts' own, which a quiet line does not draw. */
    .workspace-status[data-quiet] {
      align-content: start;
      min-height: calc(var(--size-control-target) + var(--space-1) + var(--size-status-line));
    }
  }
}

/* Keep the reference legible when the clear button joins it. The controls keep
   their full hit areas. Only the space inside the selector and the field changes. */
@container workspace (width <= 420px) {
  .workspace-tools {
    --space-compact-button-inset: var(--space-2);
    --space-text-input-inline: var(--space-2);
  }

  .workspace-status {
    --size-status-line: var(--size-control-target);
  }

  .workspace-figures {
    --space-compact-button-inset: var(--space-1);
    --size-button-target: var(--size-control-target);

    flex-basis: 0;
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
