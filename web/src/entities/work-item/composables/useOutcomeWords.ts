/**
 * What the waits of an item, its watches and its being put off, brought since it was last taken,
 * in the reader's words: how each ended, its condition come or not to come (`how`), and apart from
 * it the note a process wrote, which nothing reads links or marks in. A session whose client was
 * closed hears of none, so the item says it to whoever takes it next: the card each outcome (`InspectorHindrances`), a tile and a list row of
 * ready work the newest one, without its note.
 */
import { useI18n } from 'vue-i18n'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'

/** Whether the condition waited for came, or the wait ended without it. */
export type OutcomeKind = 'came' | 'ended'

type Subject = Pick<WorkItemBrief, 'wait_outcomes'>

export function useOutcomeWords() {
  const { t } = useI18n()
  const composed = useComposedText()

  /**
   * Each outcome with its event's id and its sign, oldest first; one the store kept no key of as
   * recorded.
   */
  const all = (item: Subject) =>
    (item.wait_outcomes ?? []).map((one) => {
      const outcome = one.outcome_message ? composed.outcome(one.outcome_message) : one.outcome
      const how: OutcomeKind = one.state === 'fired' ? 'came' : 'ended'
      return {
        id: one.event_id,
        how,
        sign: how === 'came' ? ('check' as const) : ('waiting' as const),
        words: t(`workItem.watches.${how}`, { outcome }),
        note: one.note ?? '',
      }
    })
  /** The newest outcome alone; undefined for an item with none. */
  const newest = (item: Subject) => all(item).at(-1)
  return { all, newest }
}
