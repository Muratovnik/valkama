import { shallowRef } from 'vue'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import { sessionDoing } from '@/shared/lib/sessionDoing.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'

/** The shell's part for one mounted piece: the conversation a press asked to read, or null. */
export function openedTranscript(turn?: () => SessionTurn | undefined) {
  const opened = shallowRef<TranscriptSelection | null>(null)
  provideTranscriptOpening({
    open: (selection) => {
      opened.value = selection
      return true
    },
    doing: () => {
      const own = turn?.()
      return own ? sessionDoing([], own) : null
    },
  })
  return opened
}
