<script setup lang="ts">
/**
 * The work of a goal or a stage: how much of it stands in each state, then the work itself as a
 * tree of rows (`ChainRows`) in the order it goes (`chainOrder`): what is finished by when it
 * closed, what is under way, and what is ahead. In scope `tree` the tree is the plan, the stages
 * open down to their tasks; in scope `chain` what was found on the way stands in it as well, each
 * finding under the item it was found in (`chainPlaces`).
 *
 * The counts are of the members the read lists (`chainCounts`): its tasks by their state, and the
 * goals and stages on a line of their own, since «In progress» is said by both and one line would
 * say it twice. Then its tasks by project where there are several, a task of several projects in
 * each, so that line adds up to no total.
 *
 * Where work is left, a long run of finished work before it would bury it, so all but the last
 * few of that run wait behind one action over the rows.
 *
 * Each count carries `data-count`: the state it counts, or the project, `none` for no project.
 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import ChainRows from '@/widgets/work-item-inspector/components/ChainRows.vue'
import { chainOrder, chainPlaces } from '@/widgets/work-item-inspector/utils/chainOrder.ts'
import { chainCounts } from '@/widgets/work-item-inspector/utils/chainSummary.ts'
import type { StandingCounts } from '@/widgets/work-item-inspector/utils/chainSummary.ts'
import type { MembersView } from '@/widgets/work-item-inspector/utils/inspectorReturn.ts'

import { waitingOn } from '@/entities/work-item/utils/waiting.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { CONTAINER_STATES, STATE_CATEGORIES } from '@/shared/api/planningModel.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  chain: WorkItemChain
  /** The space the root stands in: the reader's folds are kept by it. */
  space: string
}>()
const emit = defineEmits<{ open: [reference: string] }>()

const { t } = useI18n()

const places = computed(() => chainPlaces(props.chain))
const ordered = computed(() => chainOrder(props.chain))
const waiting = computed(() => waitingOn(props.chain.edges, props.chain.members))
const parentOf = (id: string) => places.value.get(id)?.parent ?? null
const isFound = (id: string) => places.value.get(id)?.found ?? false

/** A run of finished work longer than this folds, down to the last few before what is next. */
const FOLD_PAST = 8
const KEPT = 3
/** The finished work at the head of the order, but its last few; none where nothing is left. */
const earlier = computed(() => {
  const top = ordered.value.filter((member) => parentOf(member.work_item_id) === null)
  const finished = top.findIndex((member) => member.open)
  return finished > FOLD_PAST ? top.slice(0, finished - KEPT) : []
})
const earlierShown = ref(false)
const shown = computed(() => {
  if (earlierShown.value || earlier.value.length === 0) return ordered.value
  const hidden = new Set(earlier.value.map((member) => member.work_item_id))
  // Open work found in a finished item keeps that item in sight.
  for (const member of ordered.value) {
    if (!member.open) continue
    for (let at: string | null = member.work_item_id; at !== null; at = parentOf(at))
      hidden.delete(at)
  }
  function isHidden(id: string) {
    for (let at: string | null = id; at !== null; at = parentOf(at)) if (hidden.has(at)) return true
    return false
  }
  return ordered.value.filter((member) => !isHidden(member.work_item_id))
})
const hiddenCount = computed(() => props.chain.members.length - shown.value.length)
/** The action over the rows: what it brings back, or what it folds away again. */
const earlierLabel = computed(() =>
  earlierShown.value
    ? t('workItem.chain.contents.hideEarlier')
    : t('workItem.chain.contents.showEarlier', { count: hiddenCount.value }),
)
/** The table's name says which of the two readings it is. */
const label = computed(() =>
  t(`workItem.chain.contents.${props.chain.scope === 'tree' ? 'table' : 'tableFound'}`, {
    reference: props.chain.root.reference,
  }),
)
const foldsEarlier = computed(() => earlierShown.value || hiddenCount.value > 0)

const counted = computed(() => chainCounts(props.chain.members))
/** The states of `counts`, what goals and stages derive first, each in the model's order. */
function standings(counts: StandingCounts) {
  return [
    ...CONTAINER_STATES.map((state) => ({ state, label: t(`workItem.containerState.${state}`) })),
    // Work nobody is on stands beside the work under way it is in the state of.
    ...STATE_CATEGORIES.flatMap((state) => [
      { state, label: t(`workItem.category.${state}`) },
      ...(state === 'active' ? [{ state: 'waiting', label: t('workItem.work.waiting') }] : []),
    ]),
  ].flatMap((standing) => {
    const count = counts.get(standing.state)
    return count ? [{ ...standing, count }] : []
  })
}
/** The tasks by project, as the read orders them; a project the registry does not name by its id. */
const byProject = computed(() =>
  props.chain.by_project.map((row) => ({
    count: row.count,
    label:
      row.project_id === null
        ? t('workItem.chain.contents.noProject')
        : (row.display_name ?? row.project_id),
    project: row.project_id ?? 'none',
  })),
)
const countLines = computed(() =>
  [
    {
      key: 'category',
      label: t('workItem.chain.contents.tasks'),
      counts: standings(counted.value.tasks),
    },
    {
      key: 'container',
      label: t('workItem.chain.group.containers'),
      counts: standings(counted.value.containers),
    },
  ].filter((line) => line.counts.length > 0),
)

const rows = ref<InstanceType<typeof ChainRows> | null>(null)

/** The row of a member, the finished work opened where that held it. */
async function reveal(reference: string): Promise<HTMLElement | null> {
  const found = await rows.value?.reveal(reference)
  if (found || earlierShown.value) return found ?? null
  if (!props.chain.members.some((member) => member.reference === reference)) return null
  earlierShown.value = true
  await nextTick()
  return (await rows.value?.reveal(reference)) ?? null
}

function view(): MembersView {
  return { doneOpen: earlierShown.value, expanded: [] }
}
function restoreView(next: MembersView) {
  earlierShown.value = next.doneOpen
}

defineExpose({ restoreView, reveal, view })
</script>

<template>
  <div class="contents">
    <p
      v-for="line in countLines"
      :key="line.key"
      class="contents-counts"
      :data-counts="line.key"
    >
      <span class="contents-counts-label">{{ line.label }}</span>
      <span
        v-for="count in line.counts"
        :key="count.state"
        class="contents-count"
        :data-count="count.state"
      >
        <SemanticState
          dimension="work-item-state"
          :state="count.state"
          :label="count.label"
        />
        <span class="contents-count-value">{{ count.count }}</span>
      </span>
    </p>
    <p
      v-if="byProject.length > 1"
      class="contents-counts"
      data-counts="project"
    >
      <span class="contents-counts-label">{{ t('workItem.chain.contents.byProject') }}</span>
      <span
        v-for="count in byProject"
        :key="count.project"
        class="contents-count"
        :data-count="count.project"
      >
        <span class="contents-count-name">{{ count.label }}</span>
        <span class="contents-count-value">{{ count.count }}</span>
      </span>
    </p>

    <DataEmptyState
      v-if="chain.members.length === 0"
      :title="t('workItem.lanes.empty')"
      inline
    />
    <template v-else>
      <VButton
        v-if="foldsEarlier"
        class="contents-earlier"
        variant="text"
        size="inline"
        :aria-expanded="earlierShown"
        @click="earlierShown = !earlierShown"
      >
        {{ earlierLabel }}
      </VButton>
      <ChainRows
        ref="rows"
        :items="shown"
        :label="label"
        :parent-of="parentOf"
        :found="isFound"
        :space="space"
        :waiting="waiting"
        @open="(reference) => emit('open', reference)"
      />
    </template>
  </div>
</template>

<style scoped>
.contents {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

/* A line of counts, each a state's dot and word with its figure, wrapping between counts
   and never inside one. */
.contents-counts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  align-items: center;
  margin: 0;
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
}

.contents-counts-label {
  color: var(--color-text-muted);
}

.contents-count {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  white-space: nowrap;
}

.contents-count-name {
  color: var(--color-text);
}

.contents-count-value {
  color: var(--color-text);
  font-weight: 500;
}

.contents-earlier {
  justify-self: start;
}
</style>
