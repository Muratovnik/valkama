<script setup lang="ts">
/**
 * The bar above the work: one row of controls, one line of state.
 *
 * Text, applied conditions and the panel share one filter. Only the panel
 * has a draft, so a sequence of picks writes the address once, on Apply.
 *
 * The line under it answers the filter: how much of the open work it lets
 * through, with the way back out of it. The held count rides its condition in the
 * filter's menu. On the grouped board the line also says how many goals are drawn
 * as rows, the one thing its columns do not count.
 */
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type {
  CensusExclusion,
  TriageCount,
} from '@/pages/planning/composables/usePlanningCensus.ts'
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
  /** What the graph leaves out of its own counts. */
  exclusion: CensusExclusion | null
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
  bulk?: boolean
  creating?: boolean
  filterProject?: string
  /** The groupings the view on the stage offers: the board's unless it says. */
  groupings?: readonly ViewGrouping[]
  /** The space is being read, so the bar has nothing to count yet and says no number. */
  reading?: boolean
  restored?: boolean
  returnLabel?: string
  revealTarget?: string
  selecting?: boolean
  /** The order the view on the stage draws in; null for a view with none. */
  sort?: ViewSort | null
}>()

const emit = defineEmits<{
  'bulk': []
  'create': []
  'exit-chain': []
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
const commandLabel = computed(() => t('workItem.bulk.open'))
const picking = computed(() => (props.view === 'kanban' ? props.selecting : undefined))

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
  rows: rowsText,
} = useWorkBarLine(
  () => props,
  () => filter.value.closed,
)
const quietBoard = computed(
  () =>
    props.view === 'kanban' &&
    !props.filtered &&
    !props.restored &&
    !props.chain &&
    !elsewhereText.value,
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
const scopeTarget = useTemplateRef<HTMLDivElement>('scopeTarget')
const {
  open: panelOpen,
  dirty,
  draft,
  apply,
  cancel,
} = useFilterDraft(
  () => filter.value,
  () => JSON.stringify(['planning', props.viewPlace, props.filterProject]),
  (next) => {
    filter.value = next
  },
)
const commands = useTemplateRef<HTMLDivElement>('commands')
function focusBulk() {
  if (commands.value) placeFocus(commands.value.querySelector('button'))
  else focusField()
}
defineExpose({ focusField, focusBulk, scopeTarget, panelOpen })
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
      />
      <div
        ref="scopeTarget"
        class="workspace-scope"
      />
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
    <div class="workspace-status">
      <div class="workspace-opener">
        <FilterTrigger
          v-model:open="panelOpen"
          :dirty="dirty"
        />
      </div>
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
        :aria-busy="countsBusy"
      >
        <template v-if="closedFirst"
          ><span class="workspace-closed workspace-fact">{{ closedText }}</span> · </template
        ><span
          v-if="!reading"
          class="workspace-fact"
          :class="{ 'visually-hidden': quietBoard }"
          >{{ countsText }}</span
        ><template v-if="!reading && elsewhereText"
          >{{ BETWEEN }}<span class="workspace-fact">{{ elsewhereText }}</span></template
        ><span
          v-if="closedText && !closedFirst"
          class="workspace-closed"
        >
          · <span class="workspace-fact">{{ closedText }}</span></span
        ><span
          v-if="rowsText"
          class="workspace-rows"
        >
          <span :class="{ 'visually-hidden': quietBoard }"> · </span>{{ rowsText }}</span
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
      <div
        v-if="bulk"
        ref="commands"
        class="workspace-commands"
      >
        <VButton
          v-tooltip.name="{ text: commandLabel, clipped: true }"
          class="workspace-command"
          size="compact"
          variant="text"
          :aria-label="commandLabel"
          :aria-expanded="picking"
          reach
          @click="emit('bulk')"
        >
          <VIcon
            name="edit"
            :size="16"
          />
          <span class="workspace-command-label">{{ commandLabel }}</span>
        </VButton>
      </div>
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
/* One grammar across every module: the view switcher on the left, where the eye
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

.workspace-opener {
  display: flex;
  margin-inline-start: auto;
}

.workspace-scope {
  display: flex;

  &:empty {
    display: none;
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

/* What the filter lets through, the way out of it, and what the view leaves
   out, each a line of its own text. */
.workspace-status {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  min-width: 0;

  /* As tall as the reset beside the counts, so the work does not move when a
     filter turns on. */
  min-height: var(--size-control-inline);
}

.workspace-chip {
  max-width: 100%;
}

.workspace-commands {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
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

/* The facts and the way out of the filter, as one line of words. A line tall while the
   space is read and there is no fact yet, so the bar does not move when one arrives. */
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

/* The icon and label have different baselines. Align their targets to the
   count so the board stays put as soon as the first match appears. */
.workspace-match-action {
  vertical-align: middle;
}

.workspace-reveal {
  max-width: 100%;
  margin-inline: var(--space-1);
  overflow-wrap: anywhere;
  white-space: normal;
}

/* A control on its own ground needs room from the fact before it, not a dot. */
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

/* Keep the view controls, scope, field and action together while they fit.
   Wrap the counts and selected filters together on the next. */
@container workspace (width <= 624px) {
  .workspace-head {
    flex-flow: row wrap;
    align-items: center;

    /* The end of the first line, whatever room is left on it. Its own row
       of no height takes back the gap the wrap adds above it. */
    &::before {
      content: '';
      flex-basis: 100%;
      order: 1;
      margin-top: calc(-1 * var(--space-2));
    }
  }

  .workspace-opener {
    order: 2;
  }

  .workspace-tools,
  .workspace-status {
    display: contents;
  }

  .workspace-action {
    margin-inline-start: 0;
  }

  /* Keep the command's height beside the counts even while the next space
     loads or the filter leaves nothing to edit.
     Reserve the longest count before placing commands beside it. With zero
     basis an unbroken count could paint underneath a command in a split pane. */
  .workspace-figures {
    flex: 1 1 min-content;
    align-content: center;
    order: 2;
    min-block-size: var(--size-control-height);
  }

  .workspace-commands {
    order: 2;
  }

  /* The chain and the picked facets each take a line under it. */
  .workspace-chip,
  .workspace-chips {
    flex: 1 1 100%;
    order: 3;
  }

  /* Reserve the first chip's row so the next tap still hits the same choice. */
  .workspace-head:has(.workspace-filter[data-facet-values]) .workspace-chips:empty {
    display: flex;
    min-block-size: var(--size-control-target);
  }

  .workspace-left-out,
  .workspace-note {
    flex: 1 1 100%;
    order: 4;
  }
}

/* Keep the reference legible when the clear button joins it. The controls keep
   their full hit areas. Only the space inside the two selectors and the field changes. */
@container workspace (width <= 420px) {
  .workspace-head {
    column-gap: var(--space-1);
  }

  .workspace-tools {
    --space-compact-button-inset: var(--space-2);
    --space-text-input-inline: var(--space-2);
  }

  .workspace-figures {
    --space-compact-button-inset: var(--space-1);
    --size-button-target: var(--size-control-target);

    flex-basis: 0;
    min-block-size: var(--size-control-target);
  }

  .workspace-fact {
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .workspace-locate {
    display: block;
  }

  .workspace-head:has(.workspace-reveal) {
    .workspace-opener,
    .workspace-commands {
      align-self: flex-end;
    }
  }

  .workspace-location {
    position: absolute;
    width: 1px;
    height: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .workspace-opener {
    margin-inline-end: var(--space-1);
  }

  .workspace-opener,
  .workspace-command {
    --size-button-target: var(--size-control-target);
  }
}

/* Below one reference's worth of room keep the reading and tab order in two rows. */
@container workspace (width < 520px) {
  .workspace-tools {
    display: grid;
    flex-basis: 100%;
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .workspace-action {
    justify-self: end;
  }
}

/* The full bulk command would put a second line under the filters and first match. */
@container workspace (width <= 1080px) {
  .workspace-command-label {
    position: absolute;
    width: 1px;
    height: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
</style>
