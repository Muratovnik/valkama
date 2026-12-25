<script setup lang="ts">
/** A call's line: what was done, by what, and how it ended where that is out of the ordinary. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { callOutcome } from '@/features/session-open/transcriptRun.ts'

import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  beside: string
  name: string
  outcome: ReturnType<typeof callOutcome>
  said?: string
}>()
const { t } = useI18n()
const OUTCOMES = {
  error: 'transcript.error',
  waiting: 'transcript.waiting',
  asks: 'transcript.asks',
  unknown: 'transcript.noResult',
} as const
const outcomeHint = computed(() =>
  props.outcome === 'unknown' ? t('transcript.noResultHint') : undefined,
)
</script>

<template>
  <span data-transcript-call>{{ said || name }}</span>
  <span
    v-if="beside"
    class="call-beside"
    >{{ beside }}</span
  >
  <SemanticState
    v-if="outcome"
    v-tooltip.detail="outcomeHint"
    dimension="transcript-result"
    variant="inline"
    :state="outcome"
    :label="t(OUTCOMES[outcome])"
    quiet
  />
</template>

<style scoped>
.call-beside {
  color: var(--color-text-muted);
}
</style>
