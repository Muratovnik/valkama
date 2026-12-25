<script setup lang="ts">
/**
 * Why a task stands blocked, as a tile, a list row and a graph card say it beside its state: what
 * was written as it was blocked, in quiet ink after the sign of a wait. The words are plain, since
 * each of these places is a press of its own that a link would stand inside; the card says them
 * with their links (`InspectorHindrances`). Cut to its lines, it shows whole under the pointer.
 *
 * `waits` says instead why a task at work stands with nobody on it (`useWaitWords`): the same
 * line, its sign without the tone of a hindrance, since a merge or an answer is the way of work.
 * `outcome` says what a watch brought to work that stands ready (`useOutcomeWords`): after a check
 * when its condition came, after the sign of a wait when the wait ended without it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { OutcomeKind } from '@/entities/work-item/composables/useOutcomeWords.ts'

import { plainText } from '@/shared/lib/richText.ts'
import { semanticStatePresentation } from '@/shared/lib/uiSystem.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  reason: string
  /** It keeps to one line rather than two. */
  line?: boolean
  /** It is what a watch brought while nobody held the task: nothing holds it back. */
  outcome?: OutcomeKind
  /** It is why a task at work waits, not why one is blocked. */
  waits?: boolean
}>()

const { t } = useI18n()
const words = computed(() => plainText(props.reason))
const part = computed(() => {
  if (props.outcome) return 'outcome-reason'
  return props.waits ? 'wait-reason' : 'blocked-reason'
})
const sign = computed(() => (props.outcome === 'came' ? 'check' : 'waiting'))
const tone = computed(
  () =>
    semanticStatePresentation(
      props.waits || props.outcome
        ? { dimension: 'work-item-state', state: 'waiting' }
        : { dimension: 'work-item-readiness', state: 'blocked' },
    ).tone,
)
</script>

<template>
  <span
    class="blocked-reason"
    :data-part="part"
  >
    <VIcon
      class="blocked-reason-sign"
      :name="sign"
      :data-tone="tone"
      :size="12"
      :stroke-width="2"
    />
    <span
      v-if="!props.waits && !props.outcome"
      class="visually-hidden"
      >{{ `${t('workItem.head.blockReason')} ` }}</span
    >
    <span
      v-tooltip.clipped="words"
      class="blocked-reason-words"
      :class="{ 'one-line': line, 'two-lines': !line }"
      >{{ words }}</span
    >
  </span>
</template>

<style scoped>
.blocked-reason {
  display: flex;
  gap: var(--space-1);
  min-inline-size: 0;
  color: var(--color-text-muted);
  font: var(--font-line);
}

/* The sign stands on the first line's middle, whatever lines the words take. */
.blocked-reason-sign {
  flex: none;
  block-size: 1lh;

  &[data-tone='danger'] {
    color: var(--color-danger);
  }
}

.blocked-reason-words {
  min-inline-size: 0;
}
</style>
