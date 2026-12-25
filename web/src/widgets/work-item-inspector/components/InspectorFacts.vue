<script setup lang="ts">
/**
 * What holds for an item, under its title, as rows that each say what they are: the label in
 * the quiet ink at the start of the row, in a column of its own, and the fact after it. Its
 * priority, the state, its labels, who is on it, who else follows it and its parent are each a
 * row, in the registry's order (`ROWS`). They used to share three unlabelled rows, the state, the priority and the parent in one,
 * so the parent's arrow read as a next task and nothing said which word was which.
 *
 * The state and the priority are each said once, by the control that changes them: the chip is
 * the menu (the state's row is `InspectorStateRow`). A refused write is the host's to show; the
 * chip keeps naming what the item has, so the same change can be asked again. The labels are said
 * where they are changed: each chip filters the Work view and ends in a × that takes it off, and
 * a «+» attaches another.
 *
 * Every mark is the facet registry's, so the priority carries its glyph and its hue here as it
 * does on a tile. The parent is its own kind's sign and its reference as an item link, the same
 * link a number in text is: a press opens it through the card's own departure (its draft guard, its Back), and
 * resting on it shows its hover card. Any item may hold others, so the row is «Parent». Who is
 * on the item, and who else follows it, are the holder's rows (`InspectorHolderRows`).
 *
 * A priority or the labels just changed can be put back from their own row, until the item changes
 * again: a line for it over the title moved every row down under the pointer that had pressed one.
 *
 * Accepted work says why and when it was accepted, «Принято», under the rows, and only there.
 *
 * Every row stands at the height of the state's own chip, so the head reads the same whichever
 * facts are present and however they wrap, and a label stands on the line of its fact's words.
 * The labels' column is as wide as its longest label, which stays one line: the facts start at
 * one edge down the block. Under the rows stands how much work the item took, a quiet line of
 * its own and only where there is some.
 *
 * A card its address opens stands before its space is read, and two of these come from the
 * space: the states the item may move to and its parent's kind. Until then the state is the
 * menu it will be, naming only where the item is, and the parent stands under its own reference
 * with the parent's plain sign, so neither moves anything when the space answers.
 *
 * Each row says which fact it is in `data-fact`: the facet's id, `subscribers` for the
 * sessions that follow the item, `participants` for those working on a goal, or `acceptance`. A reader of the rows finds them by what they are, not by
 * how they are drawn.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorHindrances from '@/widgets/work-item-inspector/components/InspectorHindrances.vue'
import InspectorHolderRows from '@/widgets/work-item-inspector/components/InspectorHolderRows.vue'
import InspectorStateRow from '@/widgets/work-item-inspector/components/InspectorStateRow.vue'
import { isBlocked } from '@/widgets/work-item-inspector/utils/openBlockers.ts'
import { provideFactLinks } from '@/widgets/work-item-inspector/utils/provideFactLinks.ts'
import type { FactChange } from '@/widgets/work-item-inspector/utils/useInspectorWrites.ts'

import WorkItemLabels from '@/features/work-item-labels/WorkItemLabels.vue'

import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'
import FacetMarks from '@/entities/work-item/components/FacetMarks.vue'
import { useFacetChoices } from '@/entities/work-item/composables/useFacetChoices.ts'
import { PRIORITY_CHOICES } from '@/entities/work-item/utils/facetChoices.ts'
import { FACET_ORDER, printsFacet } from '@/entities/work-item/utils/facets.ts'
import type { FacetId } from '@/entities/work-item/utils/facets.ts'
import type { WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    busy: boolean
    item: WorkItem
    workflow: PlanningWorkflow | null
    writable: boolean
    actionPinned?: boolean
    /** Whether a question on it waits for an answer: the facts offer to go and answer it. */
    asking?: boolean
    /** The parent by its reference and its kind; the record itself names it by its reference,
        which the row shows until the space's read brings the kind. */
    parent?: Pick<WorkItem, 'kind' | 'reference'> | null
    /** The space is still being read, so the workflow and the parent are still to come. */
    spaceReading?: boolean
    /** Where the item lies, for reading what a note on lines points at. */
    target?: PlanningTarget
    /** The fact whose last change can still be taken back, from its own row. */
    undoable?: 'labels' | 'priority' | null
  }>(),
  {
    actionPinned: false,
    asking: false,
    parent: null,
    spaceReading: false,
    target: undefined,
    undoable: null,
  },
)

const emit = defineEmits<{
  claim: []
  /** A move to another state, another priority, or the labels it should carry now. */
  fact: [change: FactChange]
  filter: [token: WorkFilterToken]
  /** An item's link in the facts was pressed: the host opens it as any item from the card. */
  open: [reference: string]
  question: []
  release: []
  undo: []
}>()

const stateRow = ref<InstanceType<typeof InspectorStateRow>[]>([])
const requestMove = (state: string) => stateRow.value[0]?.requestMove(state)

/**
 * The facts that stand as rows, in the one order every surface reads an item's facets
 * (`FACET_ORDER`), as the new-task form asks for them: the template draws each row and never
 * decides where it stands. The kind stands in the head, readiness is the holder's action and
 * the steps are Overview's. The rows stood in the template's order, the parent before labels.
 */
const ROW_FACETS: ReadonlySet<FacetId> = new Set([
  'holder',
  'labels',
  'parent',
  'priority',
  'state',
])
const ROWS = FACET_ORDER.filter((facet) => ROW_FACETS.has(facet))
/**
 * Stopped work says its state first, with why and with who holds it. Put-off work is not stopped
 * and says why behind its «i»: with its state ahead too, the same rows changed places from card
 * to card for nothing the reader could name.
 */
const stateLeads = computed(() => isBlocked(props.item))
const rows = computed(() =>
  stateLeads.value
    ? ([
        'state',
        'holder',
        ...ROWS.filter((facet) => facet !== 'state' && facet !== 'holder'),
      ] as const)
    : ROWS,
)

const { t } = useI18n()
/** The holder's rows, which hold the action's place the bar takes over once it scrolls away. */
const holderRows = ref<InstanceType<typeof InspectorHolderRows> | null>(null)
const keepHolderRows = (rows: unknown) => {
  holderRows.value = rows as InstanceType<typeof InspectorHolderRows> | null
}
const actionCell = computed(() => holderRows.value?.actionCell ?? null)

/** Who decided the work is to be done, and when; null while nobody has. */
const accepted = computed(() => {
  const given = props.item.acceptance
  return given
    ? t('workItem.facts.acceptedOn', {
        basis: t(`workItem.facts.basis.${given.basis}`),
        date: when(given.at),
      })
    : null
})

const facetChoices = useFacetChoices()

/**
 * The four priorities, most pressing first, each with its glyph and what it means: the same
 * definitions an agent reads in the tool's schema, so a person choosing one reads what it
 * commits to.
 */
const priorityOptions = computed(() => facetChoices(PRIORITY_CHOICES))
const priorityName = computed(() => t(`priority.${props.item.priority}`))

/**
 * A choice made during another write is not sent, and the chip stays enabled to keep its focus:
 * disabling the control that has focus drops focus to the page.
 */
function choosePriority(priority: string) {
  if (!props.busy && priority !== props.item.priority) emit('fact', { priority })
}

/** The labels' row stands where there are labels, or where one can be attached. */
const labelsShown = computed(() => props.item.labels.length > 0 || props.writable)

const context = computed(() => ({
  parentKind: props.parent?.kind ?? props.item.parent_kind,
  parentReference: props.parent?.reference ?? props.item.parent,
}))
/** The one fact an item can lack; the others say their own word for having none. */
const hasParent = computed(() => printsFacet('parent', 'card', props.item, context.value))
/** The parent's row, held for a parent the space has still to name. */
const parentRow = computed(
  () => hasParent.value || (props.spaceReading && Boolean(props.item.parent_id)),
)

provideFactLinks(
  () => props.item.reference,
  (reference) => emit('open', reference),
)

const when = useMoment()

const filterLabel = (label: string) => emit('filter', { facet: 'labels', value: label })

defineExpose({ actionCell, requestMove })
</script>

<template>
  <div class="card-facts-block reach-room">
    <template
      v-for="facet in rows"
      :key="facet"
    >
      <template v-if="facet === 'state'">
        <InspectorStateRow
          ref="stateRow"
          :asking="asking"
          :busy="busy"
          :item="item"
          :space-reading="spaceReading"
          :target="target"
          :workflow="workflow"
          :writable="writable"
          @fact="(change) => emit('fact', change)"
          @question="emit('question')"
        />
        <InspectorHindrances :item="item" />
      </template>
      <div
        v-else-if="facet === 'priority'"
        class="card-row card-priority-row"
        data-fact="priority"
        :class="{ 'card-group-start': stateLeads }"
      >
        <span class="card-row-label beside-chip trimmed-word">{{ t('workItem.priority') }}</span>
        <div class="card-row-value">
          <ChoiceSelect
            v-if="writable"
            class="card-priority"
            size="fact"
            :model-value="item.priority"
            :options="priorityOptions"
            :label="t('workItem.head.priority', { priority: priorityName })"
            @update:model-value="choosePriority"
          >
            <template #option="{ option }">
              <FacetChoiceMark :mark="option.mark" />
            </template>
            <template #value>
              <span class="card-priority-value">
                <FacetMarks
                  surface="card"
                  :item="item"
                  :facets="['priority']"
                />
              </span>
            </template>
          </ChoiceSelect>
          <span
            v-else
            class="card-fact"
          >
            <FacetMarks
              surface="card"
              :item="item"
              :facets="['priority']"
            />
          </span>
          <VButton
            v-if="undoable === 'priority'"
            class="card-undo"
            variant="ghost"
            size="compact"
            :aria-label="t('workItem.head.undoPriority')"
            @click="emit('undo')"
            >{{ t('workItem.head.undo') }}</VButton
          >
        </div>
      </div>
      <div
        v-else-if="facet === 'labels' && labelsShown"
        class="card-row"
        data-fact="labels"
      >
        <span class="card-row-label">{{ t('workItem.labels') }}</span>
        <div class="card-row-value">
          <WorkItemLabels
            class="card-labels"
            :labels="item.labels"
            :writable="writable"
            @labels="(labels) => emit('fact', { labels })"
            @filter="filterLabel"
          />
          <VButton
            v-if="undoable === 'labels'"
            class="card-undo"
            variant="ghost"
            size="compact"
            :aria-label="t('workItem.head.undoLabels')"
            @click="emit('undo')"
            >{{ t('workItem.head.undo') }}</VButton
          >
        </div>
      </div>
      <InspectorHolderRows
        v-else-if="facet === 'holder'"
        :ref="keepHolderRows"
        :action-pinned="actionPinned"
        :item="item"
        :busy="busy"
        :writable="writable"
        @claim="emit('claim')"
        @release="emit('release')"
      />
      <div
        v-else-if="facet === 'parent' && parentRow"
        class="card-row card-parent-row"
        data-fact="parent"
      >
        <span class="card-row-label beside-chip trimmed-word">{{ t('workItem.parent') }}</span>
        <div class="card-row-value">
          <span
            v-if="hasParent"
            class="card-fact card-parent"
          >
            <FacetMarks
              surface="card"
              :item="item"
              :facets="['parent']"
              :context="context"
            />
            <RichText
              class="card-parent-link trimmed-word one-line"
              :source="context.parentReference ?? ''"
              inline
            />
          </span>
        </div>
      </div>
    </template>
    <div
      v-if="accepted"
      class="card-row"
      data-fact="acceptance"
    >
      <span class="card-row-label">{{ t('workItem.facts.accepted') }}</span>
      <p class="card-row-value card-accepted">{{ accepted }}</p>
    </div>
  </div>
</template>

<style scoped src="./InspectorFactRows.css"></style>

<style scoped src="./InspectorFacts.css"></style>

<style scoped src="@/shared/ui/reach.css"></style>
