<script setup lang="ts">
/**
 * When the session behind a holder, or the subagent that holds the item, last gave a sign and
 * with which call. A silence too long for work says so in the live queue's words, that no work
 * is seen, before the time; a turn known to run is not doubted. A session whose turn is unknown
 * is mentioned only in such a silence. `data-session-signal` marks the words.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSessionSignal } from '@/features/session-open/useSessionSignal.ts'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { signalWords } from '@/shared/lib/signalWords.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

const props = defineProps<{
  /** What must be in sight for the journal to be asked. */
  region: HTMLElement | null
  target: TranscriptTarget
  /** The session's own turn where the live frame knows it. */
  turn?: SessionTurn
}>()
const { t } = useI18n()
const now = useMinuteClock()
const signal = useSessionSignal(
  computed(() => props.region),
  () => props.target,
)
const at = computed(() => signal.value?.at ?? undefined)
const words = computed(() => {
  const said = signalWords(t, signal.value, now.value)
  const runs = props.turn?.state === 'working'
  if (said && signal.value?.silent && !runs) return `${t('liveWork.doing.waiting')} · ${said}`
  return runs || props.target.agent_id ? said : ''
})
</script>

<template>
  <time
    v-if="words"
    class="session-signal"
    :datetime="at"
    data-session-signal
    >{{ words }}</time
  >
</template>

<style scoped>
.session-signal {
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
