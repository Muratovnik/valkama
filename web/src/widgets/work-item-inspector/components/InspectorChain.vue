<script setup lang="ts">
/**
 * What this item grew into: its children and everything discovered from them,
 * how much of it is closed, where the rest stands, and whether the scope is
 * still growing.
 *
 * Relations offers this list for containers, discovered work and failed reads.
 * An item of an attached store is the exception. The chain read answers for
 * the primary store alone, so the card asks it nothing for one, and the section
 * of an item with children says where its chain can be read instead of leaving
 * the reader to wonder why there is none.
 *
 * A task is read for its links, which stand over this section, so of its chain only the work
 * further along is listed (`linked`), under a heading of its own and with nothing to count,
 * draw or forecast; until there is some, the section is not there.
 *
 * On a goal or a stage both scopes read as one tree in the order the work goes, with counts by
 * state (`ChainContents`): Contents is the work under the root, and With discoveries adds what
 * was found on the way, each finding under the item it was found in.
 * A goal or stage opens on Contents. The switch is offered
 * where the two scopes contain different work.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import CardSection from '@/widgets/work-item-inspector/components/CardSection.vue'
import ChainBlockers from '@/widgets/work-item-inspector/components/ChainBlockers.vue'
import ChainContents from '@/widgets/work-item-inspector/components/ChainContents.vue'
import ChainDetails from '@/widgets/work-item-inspector/components/ChainDetails.vue'
import ChainMembers from '@/widgets/work-item-inspector/components/ChainMembers.vue'
import {
  chainCounts,
  groupLabels,
  groupMembers,
} from '@/widgets/work-item-inspector/utils/chainSummary.ts'
import type { ChainView } from '@/widgets/work-item-inspector/utils/inspectorReturn.ts'
import { useChainForecast } from '@/widgets/work-item-inspector/utils/useChainForecast.ts'
import { useChainWait } from '@/widgets/work-item-inspector/utils/useChainWait.ts'

import { waitingOn } from '@/entities/work-item/utils/waiting.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { ChainScope, WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{
  chain: WorkItemChain | null
  failed: boolean
  /** The items a task's own links name, left out of its list; null for a goal or a stage. */
  linked: ReadonlySet<string> | null
  loading: boolean
  /** The chain read reaches this item: it is in the primary store, not an attached one. */
  readable: boolean
  scope: ChainScope
  /** The space the root stands in, by its id: the reader's folds of the contents are kept by it. */
  space: string
  lastRoot?: WorkItemChain['root'] | null
}>()

const emit = defineEmits<{
  graph: [chain: WorkItemChain]
  open: [reference: string]
  retry: []
  scope: [scope: ChainScope]
}>()

const { t } = useI18n()
const stateName = useStateName()

/** The section, whose first read is held back as every wait is, and whose Retry waits with it. */
const section = useTemplateRef<InstanceType<typeof CardSection>>('section')
const area = computed(() => (section.value?.$el as HTMLElement | undefined) ?? null)
const { held: firstHeld, shown: firstShown } = useChainWait(props, area)

/** The answer on screen is the root's contents, which stand even where nothing is inside. */
const contents = computed(() => props.chain?.scope === 'tree')

/** A task's chain past its own links. */
const further = computed(() => {
  const { chain, linked } = props
  return chain && linked ? chain.members.filter((member) => !linked.has(member.work_item_id)) : []
})

const visible = computed(() => {
  if (props.linked) return further.value.length > 0 || (props.failed && !firstHeld.value)
  if (!props.readable || firstHeld.value) return true
  return props.chain ? props.chain.total > 0 || contents.value : props.loading || props.failed
})

/** Busy only while a read runs; absent otherwise rather than a claim of `false`. */
const busy = computed(() => (props.loading ? true : undefined))

/** Whether the failure lost the chain or only its latest refresh, in the words of what was asked. */
const failureText = computed(() => {
  const words = props.scope === 'tree' ? 'workItem.chain.contents' : 'workItem.chain'
  return t(props.chain ? `${words}.refreshFailed` : `${words}.loadFailed`)
})

const scopes = computed(() => [
  { value: 'tree' as const, label: t('workItem.chain.scopeTree') },
  { value: 'chain' as const, label: t('workItem.chain.scopeChain') },
])

/**
 * Contents or Chain is a choice only where the two answer differently. Where the work grew
 * nothing past what stands under the root they are the same list. A task holds no work, so
 * its Contents would be an empty one; a goal or a stage with nothing inside yet still has
 * Contents, which says so, beside the work found from it.
 */
const twoScopes = computed(() => {
  const root = props.chain?.root ?? props.lastRoot
  if (!root || props.linked) return false
  const { chain, tree } = root.totals
  return tree !== chain && (tree > 0 || WORK_ITEM_TREE.isContainer(root))
})

const groups = computed(() => (props.chain ? groupMembers(props.chain.members) : null))

/** The open blocker each member waits on, where the blocker is another member of this chain. */
const waiting = computed(() =>
  props.chain ? waitingOn(props.chain.edges, props.chain.members) : new Map<string, string>(),
)

/** One word per group, read off the whole chain and not only the part listed. */
const labels = computed(() =>
  groups.value
    ? groupLabels(groups.value, (group) => t(`workItem.chain.group.${group}`), stateName)
    : null,
)

const listed = computed(() => (props.linked ? groupMembers(further.value) : null))

const members = ref<InstanceType<typeof ChainMembers> | null>(null)
const contentsRows = ref<InstanceType<typeof ChainContents> | null>(null)

/** The pace and the chart, one action away. */
const detailsOpen = ref(false)

/** How this section is being read, apart from the scope, which the card holds. */
function view(): Omit<ChainView, 'scope'> {
  return {
    details: detailsOpen.value,
    ...((contentsRows.value ?? members.value)?.view() ?? { doneOpen: false, expanded: [] }),
  }
}

/** Read the section the same way again: its details and its open groups. */
async function restore(next: Omit<ChainView, 'scope'>) {
  detailsOpen.value = next.details
  await nextTick()
  ;(contentsRows.value ?? members.value)?.restoreView(next)
}

/** The row of a member, shown, or null when the section does not list it. */
async function reveal(reference: string) {
  return (await (contentsRows.value ?? members.value)?.reveal(reference)) ?? null
}

/** The days count tasks alone, so what is left to close is the tasks' too. */
const paced = computed(
  () => props.chain && { ...props.chain, open: chainCounts(props.chain.members).open },
)
const { pace, verdict } = useChainForecast(() => paced.value)
const moving = computed(
  () =>
    !props.linked &&
    props.chain &&
    props.chain.total > 0 &&
    (verdict.value !== '' || props.chain.series.length > 1),
)

/** What the section lists, and how much of it: the work under the root, the root not counted. */
const heading = computed(() => {
  if (props.linked) return t('workItem.chain.further')
  // The switch under it names the two scopes, so over them the heading names what they are of.
  if (twoScopes.value) return t('workItem.chain.title')
  return t(contents.value ? 'workItem.chain.scopeTree' : 'workItem.chain.scopeChain')
})
const counted = computed(() => {
  if (firstHeld.value) return ''
  return props.linked ? further.value.length || '' : (props.chain?.total ?? '')
})

const showBlockers = computed(() => props.chain && WORK_ITEM_TREE.isContainer(props.chain.root))
// The section takes focus only from the head's answer, whose press leads here.
defineExpose({ restore, reveal, view })
</script>

<template>
  <CardSection
    v-if="visible"
    ref="section"
    name="chain"
    tabindex="-1"
    :title="heading"
    :count="counted"
    :aria-busy="busy"
    :aria-label="t('workItem.chain.title')"
  >
    <template
      v-if="chain && !firstHeld && !linked"
      #actions="{ size }"
    >
      <VButton
        variant="text"
        :size="size"
        @click="emit('graph', chain)"
      >
        {{ t('workItem.chain.showOnGraph') }}
      </VButton>
    </template>
    <SegmentedControl
      v-if="twoScopes"
      class="chain-scope"
      size="compact"
      :label="t('workItem.chain.scopeLabel')"
      :model-value="scope"
      :options="scopes"
      @update:model-value="(next) => emit('scope', next)"
    />

    <DataEmptyState
      v-if="!readable"
      :title="t('workItem.chain.primaryOnly')"
      inline
    />

    <WaitBlock
      v-if="firstHeld"
      form="rows"
      :shown="firstShown"
    />
    <div
      v-if="failed"
      v-show="!firstHeld"
      class="chain-failure"
      role="alert"
    >
      <span>{{ failureText }}</span>
      <VButton
        variant="ghost"
        size="inline"
        :disabled="loading"
        @click="emit('retry')"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
    </div>

    <div
      v-if="chain && !firstHeld"
      class="chain-body"
    >
      <ChainBlockers
        v-if="showBlockers"
        :chain="chain"
      />

      <ChainContents
        v-if="!linked"
        ref="contentsRows"
        :chain="chain"
        :space="space"
        @open="(reference) => emit('open', reference)"
      />
      <ChainMembers
        v-else-if="listed && labels"
        ref="members"
        :groups="listed"
        :labels="labels"
        :waiting="waiting"
        @open="(reference) => emit('open', reference)"
      />

      <!-- Where it is heading and how it got here, the whole chain's: after the work itself,
           which is what the section is opened for. -->
      <div
        v-if="moving"
        class="chain-history"
      >
        <p
          v-if="verdict"
          class="chain-forecast"
        >
          {{ verdict }}
        </p>
        <ChainDetails
          v-if="chain.series.length > 1"
          v-model:open="detailsOpen"
          :pace="pace"
          :series="chain.series"
        />
      </div>
    </div>
  </CardSection>
</template>

<style scoped>
.chain-scope {
  justify-self: start;
}

/* The parts, what is in the way, the figures and the list, stand further apart than the rows inside
   any one of them, or they read as one run of equal rows. */
.chain-body {
  display: grid;
  gap: var(--space-5);
  min-width: 0;
}

.chain-history {
  display: grid;
  gap: var(--space-1);
}

/* Whether and when the open part closes is what the line above it is read
   for, so it ranks next to it: its tone, the detail's size and weight. */
.chain-forecast {
  margin: 0;
  color: var(--color-text);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
}

.chain-failure {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
