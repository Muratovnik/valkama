import { computed } from 'vue'

import { useAnswerWords } from '@/features/input-requests/composables/useAnswerWords.ts'
import { kindRecord } from '@/features/input-requests/utils/questionKinds.ts'
import {
  isCommentList,
  requestIdentity,
  targetIdentity,
} from '@/features/input-requests/utils/requestIdentity.ts'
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
  const otherPending = (current: InputRequestEntry) =>
    entries().filter(
      (entry) =>
        entry.request.status === 'pending' &&
        !isCommentList(entry) &&
        targetIdentity(entry.target) === targetIdentity(current.target) &&
        entry.request.request_id !== current.request.request_id,
    )
  /** A question's answers as its buttons say them over what its form holds now. */
  const answersOf = (entry: InputRequestEntry) =>
    kindRecord(entry, wordsOf(entry.request), draftFor(entry)).answers
  /** A question as the record of its kind, its answers over what its form holds now. */
  const recordOver = (entry: InputRequestEntry) => ({
    ...recordOf(entry),
    answers: answersOf(entry),
  })
  const relatedQuestions = (entry: InputRequestEntry) =>
    recordOf(entry).kind === 'review' ? otherPending(entry) : undefined
  return { recordOf, recordOver, answersOf, relatedQuestions }
}
