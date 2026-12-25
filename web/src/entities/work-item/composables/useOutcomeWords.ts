/**
 * What the watches that ended on an item since it was last taken brought, in the reader's words:
 * how each ended, its condition come or not to come (`how`), and apart from it the note a signal carried, which a process wrote and nothing
 * reads links or marks in. A session whose client was closed hears of none, so the item says it to
 * whoever takes it next: the card each outcome (`InspectorHindrances`), a tile and a list row of
 * ready work the newest one, without its note.
 */
import { useI18n } from 'vue-i18n'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'

/** Whether the condition a watch waited for came, or the wait ended without it. */
export type OutcomeKind = 'came' | 'ended'

type Subject = Pick<WorkItemBrief, 'watch_outcomes'>

export function useOutcomeWords() {
  const { t } = useI18n()
  const composed = useComposedText()

  /**
   * Each outcome with its watch's id and its sign, oldest first; one the store kept no key of as
   * recorded.
   */
  const all = (item: Subject) =>
    (item.watch_outcomes ?? []).map((watch) => {
      const outcome = watch.outcome_message
        ? composed.outcome(watch.outcome_message)
        : (watch.outcome ?? '')
      const how: OutcomeKind = watch.state === 'fired' ? 'came' : 'ended'
      return {
        id: watch.watch_id,
        how,
        sign: how === 'came' ? ('check' as const) : ('waiting' as const),
        words: t(`workItem.watches.${how}`, { outcome }),
        note: watch.note ?? '',
      }
    })
  /** The newest outcome alone; undefined for an item with none. */
  const newest = (item: Subject) => all(item).at(-1)
  return { all, newest }
}
