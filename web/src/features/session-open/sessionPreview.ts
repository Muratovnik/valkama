/** The card a conversation's name brings up, and what a screen reader hears in its place. */
import { h } from 'vue'

import SessionCard from '@/features/session-open/SessionCard.vue'
import { useSessionFacts } from '@/features/session-open/sessionFacts.ts'

import type { ReferencePreview } from '@/shared/lib/referenceLinks.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'

export function useSessionPreview() {
  const factsOf = useSessionFacts()
  return (target: TranscriptSelection): ReferencePreview => ({
    describe() {
      const { facts, title } = factsOf(target)
      return [title, facts].filter(Boolean).join('. ')
    },
    render: () => h(SessionCard, { target }),
  })
}
