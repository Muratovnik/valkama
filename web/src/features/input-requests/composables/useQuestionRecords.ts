import { computed } from 'vue'

import { useAnswerWords } from '@/features/input-requests/composables/useAnswerWords.ts'
import { kindRecord } from '@/features/input-requests/utils/questionKinds.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/** A question offers the same decisions in its discussion and in the queue. */
export function useQuestionRecords(
  entries: () => readonly InputRequestEntry[],
  draftFor: (entry: InputRequestEntry) => RequestDraft,
) {
  const wordsOf = useAnswerWords()
  /** Each question as the record of its kind, its answers in the person's words. */
  const records = computed(
    () =>
      new Map(
        entries().map((entry) => [
          requestIdentity(entry),
          kindRecord(entry, wordsOf(entry.request)),
        ]),
      ),
  )
  const recordOf = (entry: InputRequestEntry) =>
    records.value.get(requestIdentity(entry)) ?? kindRecord(entry, wordsOf(entry.request))
  /** A question's answers as its buttons say them over what its form holds now. */
  const answersOf = (entry: InputRequestEntry) =>
    kindRecord(entry, wordsOf(entry.request), draftFor(entry)).answers
  /** A question as the record of its kind, its answers over what its form holds now. */
  const recordOver = (entry: InputRequestEntry) => ({
    ...recordOf(entry),
    answers: answersOf(entry),
  })
  return { recordOf, recordOver, answersOf }
}
