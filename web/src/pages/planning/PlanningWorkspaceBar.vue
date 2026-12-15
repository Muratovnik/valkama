<script setup lang="ts">
/**
 * The bar above the work: one row of controls, one line of state.
 *
 * The row is the view and its menu, then the filter, with the one primary action
 * at its end, where every module puts it. The menu stands by the view because what
 * it holds arranges what is drawn — the view's grouping and order — or brings a whole view
 * back, a saved one (`PlanningViewMenu`); everything to the right of it narrows
 * what is drawn, so the two are not read as one set of filters. The filter is one
 * field — text and facet chips — and the menu it opens, because the five queue
 * segments that stood beside a search were two controls for one population, and two
 * of them repeated columns the board already draws. The two presets that stood
 * beside it, and the grouping that stood among them, read as three filters; the
 * presets are conditions in the filter's menu now.
 *
 * The line under it answers the filter: how much of the open work it lets
 * through, with the way back out of it. The held count rides its condition in the
 * filter's menu. On the grouped board the line also says how many goals are drawn
 * as rows, the one thing its columns do not count.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { CensusExclusion } from '@/pages/planning/composables/usePlanningCensus.ts'
import type { ViewGrouping } from '@/pages/planning/composables/usePlanningChainScope.ts'
import { useWorkBarLine } from '@/pages/planning/composables/useWorkBarLine.ts'
import PlanningClosedDays from '@/pages/planning/PlanningClosedDays.vue'
import PlanningViewMenu from '@/pages/planning/PlanningViewMenu.vue'
import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'
import { graphView } from '@/pages/planning/utils/graphView.ts'

import type { ViewSort } from '@/widgets/work-item-views/utils/workOrder.ts'

import { useWorkFilter } from '@/features/work-filter/useWorkFilter.ts'

import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'
import { WORK_COMMANDS } from '@/entities/work-item/utils/workCommands.ts'
import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import FacetFilter from '@/shared/ui/FacetFilter.vue'
import FacetFilterChips from '@/shared/ui/FacetFilterChips.vue'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import ScopeChip from '@/shared/ui/ScopeChip.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  /** A refresh is in flight. */
  busy: boolean
  /** The states the workflow has, by category, for the filter menu. */
  categories: readonly NonNullable<WorkItemBrief['state']>['category'][]
  /** The chain the board or the list is narrowed to; the graph names its own. */
  chain: string | null
  /** The space's own work; `elsewhere`, the cards of other spaces that name its project. */
  counts: {
    elsewhere: number
    held: number
    matchedClosed: number
    matchedOpen: number
    open: number
    total: number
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
  bulk?: boolean
  columns?: readonly { key: string; label: string }[]
  /** The groupings the view on the stage offers: the board's unless it says. */
  groupings?: readonly ViewGrouping[]
  /** The space is being read, so the bar has nothing to count yet and says no number. */
  reading?: boolean
  returnLabel?: string
  /** The order the view on the stage draws in; null for a view with none. */
  sort?: ViewSort | null
}>()

const emit = defineEmits<{
  'bulk': []
  'column': [state: string]
  'create': []
  'exit-chain': []
  /** Search every project for the filter's text, from the last row of its menu. */
  'find': [text: string]
  'group': [grouping: ViewGrouping]
  'help': []
  'return': []
  'sort': [sort: ViewSort]
  /** A saved view chosen, with its layout and full filter. */
  'state': [state: Record<string, string | number | boolean>]
  'view': [mode: PlanningViewMode]
}>()

const filter = defineModel<WorkFilter>('filter', { required: true })

const { t } = useI18n()

const createHint = computed(() =>
  t('workCommands.createHint', { key: WORK_COMMANDS.create.keys[0] }),
)
const helpLabel = computed(() => t(WORK_COMMANDS.help.label))
const helpKey = WORK_COMMANDS.help.keys[0]
const commands = computed<MenuEntry[]>(() => [
  {
    kind: 'action',
    key: 'bulk',
    label: t('workItem.bulk.open'),
    opens: true,
    select: () => emit('bulk'),
  },
  {
    kind: 'action',
    key: 'help',
    label: `${helpLabel.value} · ${helpKey}`,
    opens: true,
    select: () => emit('help'),
  },
])
const columnEntries = computed<MenuEntry[]>(() =>
  (props.columns ?? []).map(({ key, label }) => ({
    kind: 'action',
    key,
    label,
    select: () => emit('column', key),
  })),
)
const commandMenus = computed(() =>
  [
    {
      label: t('workItem.viewMenu.columns'),
      icon: 'layout-dashboard',
      entries: columnEntries.value,
    },
    {
      label: t('workItem.viewMenu.commands'),
      icon: 'more',
      entries: props.bulk ? commands.value : [],
    },
  ].filter(({ entries }) => entries.length > 0),
)

const VIEW_MODES: readonly PlanningViewMode[] = ['kanban', 'list', 'graph']
const viewSegments = computed(() =>
  VIEW_MODES.map((mode) => ({ value: mode, label: t(`workItem.view.${mode}`) })),
)
function pickView(mode: string) {
  if ((VIEW_MODES as readonly string[]).includes(mode)) emit('view', mode as PlanningViewMode)
}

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
} = useWorkBarLine(() => props)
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
/** Reset takes the button that did it away, so the caret goes to the field. */
function reset() {
  filter.value = EMPTY_WORK_FILTER
  focusField()
}
const chips = useTemplateRef<{ focusLast: () => boolean }>('chips')
function focusChips() {
  chips.value?.focusLast()
}
const scopeTarget = useTemplateRef<HTMLDivElement>('scopeTarget')
defineExpose({ focusField, scopeTarget })
</script>

<template>
  <header class="workspace-head">
    <div class="workspace-tools">
      <!-- Reaching for the switch is the intent to use it: the board and the
           list are already here, so the graph is what it would download. -->
      <SegmentedControl
        class="workspace-view-segments"
        size="compact"
        :model-value="view"
        :options="viewSegments"
        :label="t('workItem.viewLabel')"
        @focusin="graphView.prefetch"
        @pointerenter="graphView.prefetch"
        @update:model-value="(mode) => emit('view', mode)"
      />
      <ChoiceSelect
        class="workspace-view-menu"
        size="compact"
        :model-value="view"
        :options="viewSegments"
        :label="t('workItem.viewLabel')"
        @focusin="graphView.prefetch"
        @update:model-value="pickView"
      />
      <PlanningViewMenu
        :grouping="grouping"
        :groupings="groupings"
        :place="viewPlace"
        :sort="sort ?? null"
        :state="routeState"
        @group="(value) => emit('group', value)"
        @sort="(value) => emit('sort', value)"
        @state="(state) => emit('state', state)"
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
        @chips="focusChips"
        @choose="work.choose"
        @find="(text) => emit('find', text)"
        @pick="work.pick"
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
        v-if="writable"
        v-tooltip.detail="createHint"
        class="workspace-action"
        variant="primary"
        reach
        @click="emit('create')"
      >
        <span aria-hidden="true">+</span
        ><span class="workspace-action-text">{{ t(WORK_COMMANDS.create.label) }}</span>
      </VButton>
    </div>
    <div class="workspace-status">
      <VButton
        v-if="returnLabel"
        class="workspace-return"
        size="compact"
        variant="ghost"
        @click="emit('return')"
        >{{ returnLabel }}</VButton
      >
      <ScopeChip
        v-if="chain"
        class="workspace-chip"
        :label="t('graph.chainChip', { reference: chain, count: counts.total })"
        :exit-label="t('graph.chainExit', { reference: chain })"
        @exit="emit('exit-chain')"
      />
      <div class="workspace-chips">
        <FacetFilterChips
          ref="chips"
          class="workspace-facets"
          :chips="work.chips.value"
          :label="t('workItem.filter.tokens')"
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
        <span
          v-if="!reading"
          class="workspace-fact"
          >{{ countsText }}</span><template v-if="!reading && elsewhereText"
          >{{ BETWEEN }}<span class="workspace-fact">{{ elsewhereText }}</span></template
        ><span
          v-if="closedText"
          class="workspace-closed"
        >
          · <span class="workspace-fact">{{ closedText }}</span></span
        ><span
          v-if="rowsText"
          class="workspace-rows"
        >
          · <span class="workspace-fact">{{ rowsText }}</span></span
        ><template v-if="filtered">
          ·
          <VButton
            size="inline"
            variant="ghost"
            @click="reset"
            >{{ t('workItem.filter.reset') }}</VButton
          ></template
        >
      </p>
      <div class="workspace-commands">
        <VMenu
          v-for="menu in commandMenus"
          :key="menu.icon"
          size="compact"
          :label="menu.label"
          :entries="menu.entries"
        >
          <template #trigger>
            <VButton
              v-tooltip.name="{ text: menu.label, clipped: true }"
              class="workspace-command"
              size="compact"
              variant="text"
              :aria-label="menu.label"
            >
              <VIcon
                :name="menu.icon"
                :size="16"
              />
              <span class="workspace-command-label">{{ menu.label }}</span>
            </VButton>
          </template>
        </VMenu>
        <VButton
          v-if="!bulk"
          v-tooltip.name="{ text: helpLabel, clipped: true }"
          class="workspace-command"
          size="compact"
          variant="text"
          :aria-label="helpLabel"
          :aria-keyshortcuts="helpKey"
          @click="emit('help')"
        >
          <span aria-hidden="true">{{ helpKey }}</span>
          <span class="workspace-command-label">{{ helpLabel }}</span>
        </VButton>
      </div>
      <p
        v-if="!stored"
        class="workspace-left-out"
      >
        {{ t('workItem.filter.incomplete') }}
      </p>
      <p
        v-if="!writable"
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
</template>

<style scoped>
/* One grammar across every module: the view switcher on the left, where the eye
   starts, and the one primary action on the right. The head is the anchor the
   filter's menu spans on a phone. */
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
  min-height: var(--size-control-height-compact);
}

.workspace-scope {
  display: flex;

  &:empty {
    display: none;
  }
}

.workspace-view-menu {
  display: none;
  flex: 0 0 auto;
}

.workspace-action {
  min-height: var(--size-control-height-compact);
  margin-inline-start: auto;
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
  margin-inline-start: auto;
}

/* The picked facets, first on the line they explain, and the days of «Closed in a period» of the
   reader's own after them; gone with the last one. */
.workspace-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  min-width: 0;

  &:empty {
    display: none;
  }
}

/* The scrollport must include the outward focus ring even at the ends. Borrow
   that room from the gaps so a single row keeps its height and alignment. */
.workspace-chips .workspace-facets {
  --space-facet-ring-room: calc(var(--size-focus-ring) + var(--space-half));

  max-block-size: min(20vh, 12rem);
  padding: var(--space-facet-ring-room);
  margin: calc(-1 * var(--space-facet-ring-room));
  overflow: auto;
  overscroll-behavior: contain;
  scroll-padding: var(--space-facet-ring-room);
}

/* The facts and the way out of the filter, as one line of words. A line tall while the
   space is read and there is no fact yet, so the bar does not move when one arrives. */
.workspace-figures {
  min-width: 0;
  min-block-size: 1lh;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-count);
  font-variant-numeric: tabular-nums;
}

/* A fact never breaks inside itself: «319 открытых из 1267» wrapped mid-number
   at 390. The line breaks between facts, and a separator rides on the start of the
   fact after it. */
.workspace-fact {
  white-space: nowrap;
}

.workspace-left-out {
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-count);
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

/* Leave enough room for the filter before the view switch also becomes a menu. */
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

/* A phone: the view becomes a menu and the action its sign, so the view, its
   menu, the filter and the action hold the first line. The two rows give up their
   own boxes and wrap as one: the picked facets and the counts share the second
   line instead of each taking one. */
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

  .workspace-tools,
  .workspace-status {
    display: contents;
  }

  .workspace-view-segments {
    display: none;
  }

  .workspace-view-menu {
    display: block;
  }

  /* Give the two neighbouring icon buttons distinct touch targets. */
  .workspace-scope {
    margin-inline-start: var(--space-1);
  }

  .workspace-action {
    margin-inline-start: 0;
  }

  /* The second line: what the filter lets through. As tall as the reset that joins
     it, as the wide bar's line is, so the work does not move when a filter turns on.
     Reserve the longest count before placing commands beside it. With zero
     basis an unbroken count could paint underneath a command in a split pane. */
  .workspace-figures {
    flex: 1 1 min-content;
    align-content: center;
    order: 2;
    min-block-size: var(--size-control-inline);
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

  /* Picking a value can add a chip or remove a whole line of counts. Keep
     the choices under the same tap until the reader leaves the values. */
  .workspace-head:has(.workspace-filter[data-facet-values]) {
    .workspace-chips,
    .workspace-closed,
    .workspace-rows {
      display: none;
    }
  }

  .workspace-left-out,
  .workspace-note {
    flex: 1 1 100%;
    order: 4;
  }
}

/* Preserve the counts and their reset when the second row has little room. */
@container workspace (width <= 420px) {
  .workspace-command {
    --size-button-target: var(--size-control-target);
  }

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
