import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { kindRecord } from '@/features/input-requests/utils/questionKinds.ts'
import { answersOver } from '@/features/input-requests/utils/questionRecord.ts'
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
  const { t } = useI18n()
  /** Each question as the record of its kind, its answers in the person's words. */
  const records = computed(
    () =>
      new Map(
        entries().map((entry) => [
          requestIdentity(entry),
          kindRecord(entry, (option) => t(`requests.kinds.answers.${option}`)),
        ]),
      ),
  )
  const recordOf = (entry: InputRequestEntry) =>
    records.value.get(requestIdentity(entry)) ?? kindRecord(entry, String)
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
    answersOver(
      recordOf(entry).answers,
      draftFor(entry),
      (answer, n) => t('requests.kinds.counted', { answer, n }),
      t('requests.kinds.tickFirst', { drop: t('requests.kinds.answers.drop') }),
    )
  const relatedQuestions = (entry: InputRequestEntry) =>
    recordOf(entry).kind === 'review' ? otherPending(entry) : undefined
  return { recordOf, answersOf, relatedQuestions }
}
