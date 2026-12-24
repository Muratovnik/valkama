<script setup lang="ts">
/**
 * What a goal's or a stage's card answers first, right under its title: how much of the work
 * inside is left, how much can be started and what is in the way.
 *
 * Its figures are its tasks', as the contents in Relations count them off the same read
 * (`contents`) and its row in Volumes does; the goals and stages under it are no work left. What
 * waits is what the first obstacle there is read from (`chainHindrances`). An item that waits
 * and an item that holds others back are told apart by their words: only the second is in the
 * way, and it says how many it holds. Where several hold work back, the one that holds the most
 * is named and the rest are a number.
 *
 * Until the first answer the line keeps its place and says no figure; a failed read says so with
 * its Retry, and a failed refresh keeps the last answer above those words. `data-goal-answer`
 * says which of these stands, and `data-part` which part of the answer each piece is.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { chainCounts } from '@/widgets/work-item-inspector/utils/chainSummary.ts'
import { chainHindrances } from '@/widgets/work-item-inspector/utils/chainWaits.ts'
import { provideFactLinks } from '@/widgets/work-item-inspector/utils/provideFactLinks.ts'
import { useChainWait } from '@/widgets/work-item-inspector/utils/useChainWait.ts'
import type { ChainReading } from '@/widgets/work-item-inspector/utils/useWorkItemChain.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{
  contents: ChainReading
  item: Pick<WorkItem, 'confirmation' | 'container_state' | 'reference'>
}>()
const emit = defineEmits<{
  /** The work itself was asked for: the contents in Relations. */
  contents: []
  open: [reference: string]
}>()

const { t } = useI18n()
provideFactLinks(
  () => props.item.reference,
  (reference) => emit('open', reference),
)

const area = ref<HTMLElement | null>(null)
const { held, shown } = useChainWait(
  {
    get chain() {
      return props.contents.chain
    },
    get loading() {
      return props.contents.loading
    },
  },
  area,
)

const chain = computed(() => (held.value ? null : props.contents.chain))
const failed = computed(() => props.contents.failed && !held.value)
const standing = computed(() => {
  if (chain.value) return 'answered'
  return failed.value ? 'failed' : 'waiting'
})

const busy = computed(() => (props.contents.loading ? true : undefined))
/** Whether the failure lost the answer or only its latest refresh. */
const failureText = computed(() =>
  t(chain.value ? 'workItem.chain.contents.refreshFailed' : 'workItem.chain.contents.loadFailed'),
)
const retry = () => void props.contents.load()

const tasks = computed(() => chain.value && chainCounts(chain.value.members))
/** How much is left, which leads to the work itself; a goal with no task has none to lead to. */
const left = computed(() => {
  if (!tasks.value?.total) return null
  const { open, closed, total } = tasks.value
  return open
    ? t('workItem.chain.answer.open', { open, total }, total)
    : t('workItem.chain.answer.closed', { closed, total }, total)
})

/** What can be started, then what waits and what holds it, or that nothing does. */
function openParts(answer: WorkItemChain) {
  const { obstacles, waiting } = chainHindrances(answer)
  const [first, ...others] = obstacles
  return {
    start: answer.workable
      ? t('workItem.chain.answer.start', { count: answer.workable })
      : t('workItem.chain.answer.noneToStart'),
    clear: waiting.length === 0 && t('workItem.chain.answer.clear'),
    waiting:
      waiting.length === 1
        ? t('workItem.chain.answer.waitsOne', { reference: waiting[0].reference })
        : waiting.length > 0 && t('workItem.chain.answer.waits', waiting.length),
    obstacle:
      first !== undefined &&
      t('workItem.chain.answer.obstacle', { reference: first.reference }, first.holds),
    others: others.length > 0 && t('workItem.chain.answer.others', others.length),
  }
}

/** Whose word the close waits for: the owner is asked only once the sessions working there kept silent. */
const confirmer = computed(() => {
  if (props.item.confirmation?.left_for_next_session) return 'next'
  return props.item.confirmation?.asked ? 'owner' : 'agents'
})

/** The parts after the first that this answer has, by name, in the order they are read. */
const parts = computed(() => {
  if (!chain.value || !tasks.value) return []
  const said: Record<string, string | false> = {
    empty: tasks.value.total === 0 && t('workItem.lanes.empty'),
    ...(chain.value.open > 0 && tasks.value.total > 0 && openParts(chain.value)),
    confirmation:
      chain.value.open === 0 &&
      chain.value.total > 0 &&
      props.item.container_state === 'awaiting_confirmation' &&
      t(`workItem.chain.answer.confirmation.${confirmer.value}`),
  }
  return Object.entries(said).flatMap(([key, text]) => (text ? { key, text } : []))
})
</script>

<template>
  <div
    ref="area"
    class="goal-answer"
    :aria-busy="busy"
    :data-goal-answer="standing"
  >
    <span
      v-if="standing === 'waiting'"
      class="goal-answer-quiet"
      ><WaitBlock
        form="value"
        :shown="shown"
    /></span>
    <div
      v-if="chain"
      class="inline-facts"
    >
      <span
        v-if="left"
        class="goal-answer-left"
        data-part="left"
      >
        <VButton
          class="goal-answer-contents"
          variant="text"
          size="inline"
          flush
          reach
          @click="emit('contents')"
          >{{ left }}</VButton
        >
      </span>
      <RichText
        v-for="part in parts"
        :key="part.key"
        :data-part="part.key"
        :source="part.text"
        inline
      />
    </div>
    <div
      v-if="failed"
      class="goal-answer-failure goal-answer-quiet"
    >
      <span>{{ failureText }}</span>
      <VButton
        variant="ghost"
        size="inline"
        :disabled="contents.loading"
        @click="retry"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
    </div>
  </div>
</template>

<style scoped src="./inlineFacts.css"></style>

<style scoped>
/* One line tall before its answer comes, so an answer that fits a line moves nothing. */
.goal-answer {
  min-width: 0;
  min-height: var(--size-control-inline);
  color: var(--color-text);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;

  & .inline-facts {
    /* Closer than a line of facts, so that a phone's first line holds the first three. */
    --space-between-facts: var(--space-3);

    align-items: center;
  }
}

/* The button's own box, with no line of text round it to make the first row taller. */
.goal-answer-left {
  display: flex;

  /* The room the button's hover ground keeps after its words is not a gap of the line's. */
  margin-inline-end: calc(-1 * var(--space-fill-inset));
}

.goal-answer-contents {
  color: var(--color-text);
  font-weight: inherit;
  text-decoration: underline;
  text-underline-offset: var(--space-half);
}

.goal-answer-quiet {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.goal-answer-failure {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
</style>
