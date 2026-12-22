import { useI18n } from 'vue-i18n'

import { untilCame } from '@/features/input-requests/utils/agentProposal.ts'
import { answerWords } from '@/features/input-requests/utils/answerWords.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

/** The words of a question's answers (`answerWords`), redrawn as the language changes or a day comes. */
export function useAnswerWords() {
  const i18n = useI18n()
  const { state, until } = useComposedText()
  const now = useMinuteClock()
  return (request: InputRequestEntry['request']) =>
    answerWords(request, {
      knows: (key) => i18n.te(key),
      passed: (day) => untilCame(day, now.value),
      say: (key, values = {}) => i18n.t(key, values),
      state,
      until,
    })
}
