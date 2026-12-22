import type { Ref } from 'vue'

import { useJournalPoll } from '@/features/session-open/useJournalPoll.ts'

import { sessionSignal } from '@/shared/api/sessionTranscriptApi.ts'
import type { SessionSignal, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

const UNAVAILABLE: SessionSignal = { state: 'unavailable', at: null, tool: null, silent: false }

/**
 * When a live session, or the subagent its target names, last gave a sign, and its latest
 * call. Null until the first answer. `signalWords` says it.
 */
export function useSessionSignal(
  region: Readonly<Ref<HTMLElement | null>>,
  current: () => TranscriptTarget,
  reading: () => boolean = () => true,
) {
  return useJournalPoll(region, current, {
    allowed: reading,
    failed: UNAVAILABLE,
    read: sessionSignal,
  }).answer
}
