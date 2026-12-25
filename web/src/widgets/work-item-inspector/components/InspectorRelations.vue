<script setup lang="ts">
/**
 * What an item stands in relation to, each other item once: the direct links by relation, then
 * the work further along the chain (the slot, `InspectorChain`), which leaves out what the links
 * already name. A goal or a stage is read for the work inside it, so there the chain comes first.
 * Over all of it stands the item's place in the plan (the `place` slot, `InspectorPlace`).
 *
 * How the whole of it hangs together is the board's graph to draw, one press away.
 */
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import CardSection from '@/widgets/work-item-inspector/components/CardSection.vue'
import InspectorEvidence from '@/widgets/work-item-inspector/components/InspectorEvidence.vue'
import InspectorMovedConditions from '@/widgets/work-item-inspector/components/InspectorMovedConditions.vue'
import RelatedWorkPicker from '@/widgets/work-item-inspector/components/RelatedWorkPicker.vue'
import RelationTarget from '@/widgets/work-item-inspector/components/RelationTarget.vue'

import { isSymmetricLink } from '@/entities/work-item/utils/linkDirection.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { linkWorkItems } from '@/shared/api/planningApi.ts'
import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { LINK_KINDS } from '@/shared/api/planningModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { useNotice } from '@/shared/lib/notice.ts'
import { standingOf } from '@/shared/lib/standing.ts'
import type { StandingItem } from '@/shared/lib/standing.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  item: WorkItem
  writable: boolean
  chain?: WorkItemChain | null
  space?: string
  suspended?: boolean
  /** Reads the card again after a change, done once what it shows is the change. */
  reread: () => Promise<unknown>
}>()
const emit = defineEmits<{
  graph: [chain: WorkItemChain]
  open: [reference: string]
}>()
/** The groups the reader opened or folded, by key; a group not named keeps its first state. */
const opened = defineModel<Record<string, boolean>>('opened', { default: () => ({}) })
const { t } = useI18n()
const say = useNotice()
const sayUndoable = useUndoNotice()
type Link = WorkItem['links'][number]
type Group = { key: string; links: Link[] }

const standingName = useStandingName()
/** Where the other end stands, as its own card says it; null where the server could not say. */
function standing(link: Link): StandingItem | null {
  const { container_state, state_category: category, state_name: name, work } = link
  if (category && name) return { state: { category, name }, work }
  return container_state ? { container_state, state: null } : null
}

const container = computed(() => WORK_ITEM_TREE.isContainer(props.item))
/** The chain a task's graph is opened on; a goal's own section offers it over its contents. */
const graphed = computed(() =>
  !container.value && props.chain && props.chain.total > 0 ? props.chain : null,
)
const pickerOpen = ref(false)
// Never leave the search open over another tab.
function hideDialogs() {
  pickerOpen.value = false
}
onDeactivated(hideDialogs)
// Keep the reading and its scroll height in a background workspace tab.
watch(
  () => props.suspended,
  (hidden) => {
    if (hidden) hideDialogs()
  },
)
const busy = ref(false)
const root = ref<HTMLElement | null>(null)
/**
 * A removal disables every remove while it waits, the one pressed among them, and the browser
 * drops focus from it to the page: a refused removal left the reader there. It takes focus back
 * once the wait is over (`useFocusThroughWait`); a removal that takes the row moves focus
 * to the section's title.
 * A removal that went through waits on until the card is read again: its row stands until
 * then, and its remove, enabled, sent the same removal a second time.
 */
useFocusThroughWait(
  () => root.value,
  () => busy.value,
)
const error = ref<FailureWords>('')
const waiting = computed(() => new Set(props.item.open ? props.item.waits_for : []))
/** The other end's mark: where it stands, and that it is what holds this item now. */
function mark(link: Link) {
  const stands = standing(link)
  if (!stands) return []
  const state = standingName(stands)
  const holds =
    link.kind === 'blocks' && link.direction === 'incoming' && waiting.value.has(link.reference)
  return [
    {
      label: holds ? t('workItem.chain.blockingNow', { state }) : state,
      state: standingOf(stands),
    },
  ]
}
const groups = computed(() =>
  LINK_KINDS.flatMap((kind) => {
    const directions = isSymmetricLink(kind)
      ? [{ key: kind, label: t(`workItem.relation.${kind}.outgoing`), match: () => true }]
      : (['outgoing', 'incoming'] as const).map((direction) => ({
          key: `${kind}-${direction}`,
          label:
            kind === 'blocks'
              ? t(`workItem.chain.dependency.${direction}`)
              : t(`workItem.relation.${kind}.${direction}`),
          match: (link: Link) => link.direction === direction,
        }))
    return directions
      .map((group) => ({
        key: group.key,
        label: group.label,
        links: props.item.links.filter((link) => link.kind === kind && group.match(link)),
      }))
      .filter((group) => group.links.length)
  }),
)
const linkCount = computed(() => {
  const links = props.item.links.length
  const items = new Set(props.item.links.map((link) => link.work_item_id)).size
  return items === links ? links : t('workItem.linkTotals', { items, links })
})

/**
 * A group of more than five links opens folded to its heading, which counts them by state,
 * so the groups after it and the references stand within reach; a shorter group opens. An
 * goal's fourteen «Led to» rows held everything under them a long scroll away.
 */
const FOLD_PAST = 5
const isOpen = (group: Group) => opened.value[group.key] ?? group.links.length <= FOLD_PAST
function setOpen(group: Group, open: boolean) {
  opened.value = { ...opened.value, [group.key]: open }
}
/** How many of a group's links stand in each state the server named, the most common first. */
function stateCounts(group: Group): string {
  const counts = new Map<string, number>()
  for (const link of group.links) {
    const stands = standing(link)
    if (!stands) continue
    const name = standingName(stands)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts]
    .sort((one, other) => other[1] - one[1])
    .map(([name, count]) => `${count} ${name.toLocaleLowerCase()}`)
    .join(' · ')
}
function add() {
  if (!props.writable || busy.value) return
  pickerOpen.value = true
}
let left = false
onBeforeUnmount(() => {
  left = true
})
/** The notice of a removed link outlives the card it was pressed in. */
async function putBack(ends: Parameters<typeof linkWorkItems>[0]) {
  try {
    await linkWorkItems(ends)
    if (!left) await props.reread()
  } catch (error_) {
    say(failureSentence(writeFailure(error_, t)), 'refused')
  }
}
async function remove(link: Link) {
  if (!props.writable || busy.value) return
  busy.value = true
  error.value = ''
  const incoming = link.direction === 'incoming'
  const ends = {
    id: incoming ? link.work_item_id : props.item.work_item_id,
    other: incoming ? props.item.work_item_id : link.work_item_id,
    kind: link.kind,
  }
  try {
    await linkWorkItems({ ...ends, remove: true })
    const names = { item: props.item.reference, reference: link.reference }
    sayUndoable(t('workItem.related.removed', names), () => void putBack(ends))
    await props.reread()
  } catch (error_) {
    error.value = writeFailure(error_, t)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div
    ref="root"
    class="relations"
  >
    <slot name="place" />
    <slot v-if="container" />
    <CardSection
      name="links"
      :title="t('workItem.links')"
      :count="linkCount || ''"
    >
      <template
        v-if="writable || graphed"
        #actions="{ size }"
      >
        <VButton
          v-if="graphed"
          variant="text"
          :size="size"
          @click="emit('graph', graphed)"
          >{{ t('workItem.chain.showOnGraph') }}</VButton
        >
        <VButton
          v-if="writable"
          v-tooltip.name="t('workItem.related.add')"
          variant="ghost"
          :size="size"
          :aria-label="t('workItem.related.add')"
          :disabled="busy"
          icon
          @click="add"
        >
          <VIcon name="plus" />
        </VButton>
      </template>
      <p
        v-if="error"
        class="relation-error"
        role="alert"
      >
        {{ failureSentence(error) }}
      </p>
      <FailureAnswer
        v-if="error"
        :failure="error"
      />
      <div
        v-if="groups.length"
        class="link-groups"
      >
        <VDisclosure
          v-for="group in groups"
          :key="group.key"
          class="relation-group"
          heading="h4"
          :open="isOpen(group)"
          subgrid
          @update:open="(open) => setOpen(group, open)"
        >
          <template #summary>
            {{ group.label }}
            <span class="group-count">{{ group.links.length }}</span>
            <!-- The space is the toggle's name's, which the row's gap does not give it. -->
            <span
              v-if="!isOpen(group) && stateCounts(group)"
              class="group-states"
              >{{ ` · ${stateCounts(group)}` }}</span
            >
          </template>
          <ul class="link-list">
            <li
              v-for="link in group.links"
              :key="`${link.direction}-${link.work_item_id}`"
              class="link-row reveal-row"
            >
              <RelationTarget
                :reference="link.reference"
                :title="link.title"
                in-list
                @open="emit('open', $event)"
              >
                <!-- The other end's state, when the server could say it: a finished blocker reads as finished. -->
                <SemanticState
                  v-for="{ label, state } in mark(link)"
                  :key="state"
                  class="link-state"
                  variant="inline"
                  dimension="work-item-state"
                  :state="state"
                  :label="label"
                />
              </RelationTarget>
              <VButton
                v-if="writable"
                v-tooltip.name="t('workItem.unlink')"
                class="link-remove reveal"
                variant="ghost"
                size="inline"
                :disabled="busy"
                :aria-label="
                  t('workItem.related.remove', { reference: link.reference, relation: group.label })
                "
                icon
                @click="remove(link)"
              >
                <VIcon
                  name="close"
                  :size="16"
                />
              </VButton>
            </li>
          </ul>
        </VDisclosure>
      </div>
      <DataEmptyState
        v-if="!groups.length"
        :title="t('workItem.noLinks')"
        inline
      />
      <RelatedWorkPicker
        :key="item.work_item_id"
        initial-kind="relates-to"
        initial-direction="outgoing"
        :item="item"
        :writable="writable"
        :open="pickerOpen"
        @close="pickerOpen = false"
        @changed="reread"
        @open="emit('open', $event)"
      />
    </CardSection>

    <slot v-if="!container" />

    <InspectorMovedConditions
      :item="item"
      @open="(reference) => emit('open', reference)"
    />

    <InspectorEvidence
      :suspended="suspended"
      :item="item"
      :space="space"
    />
  </div>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>

<style scoped>
.relations {
  display: grid;
  gap: var(--space-section);
}

/* One column set for every group of links, which the groups, their rows and each row's
   button subgrid: the reference, the title, the other end's state and the remove. An
   ordinary reference fills its column, so titles start on one line down the list, and a
   longer key widens the column for every row rather than moving its own title alone. A
   group folds, so it is a disclosure, and it passes the columns on to the rows it opens:
   with columns of its own each group put the state at another edge, 9 to 20px apart. */
.link-groups {
  display: grid;
  grid-template-columns: minmax(8ch, max-content) minmax(0, 1fr) auto auto;
  gap: var(--space-heading-content) var(--space-2);
  min-width: 0;
  container: link-groups / inline-size;
}

/* A group is a caption over its rows, and the rows hang directly under it: the caption
   and its count are one line of the group heading's type, in the ink every disclosure's
   words wear, and a folded group's states follow in the quieter detail. */
.relation-group {
  --space-disclosure-gap: var(--space-1);
}

.group-states {
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}

.group-count {
  font-variant-numeric: tabular-nums;
}

.relation-error {
  margin: 0;
  color: var(--color-danger);
  font: var(--font-detail);
}

.link-list {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  padding: 0;
  margin: 0;
  list-style: none;
}

/* The row's one action has the last column, so every remove stands at the same edge
   instead of wherever the title happened to end, and comes up as a row's actions do. */
.link-row {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: start;
}

/* The other end's state stands in one place on every row, whatever the title's length: in
   its own column on the title's first line, every dot on one edge. It followed the title in
   a row that wrapped, so it ended a short title's line and stood under a long one, and down
   a list it jumped between the two. A name longer than the column's room ends in an ellipsis
   and says itself whole in a hint, so one renamed state does not take every title's room. */
.link-state {
  justify-self: start;
  max-inline-size: 18ch;
}

/* A phone's list has no room for that column beside a title: it left titles 128px of 341.
   There the state stands under every title, at its edge. */
@container link-groups (width < 480px) {
  .link-state {
    grid-row: 2;
    grid-column: 2 / 4;
    max-inline-size: 100%;
  }
}
</style>
