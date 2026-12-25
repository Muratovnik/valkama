/**
 * What the watches that fired on an item since it was last taken brought, in the reader's words:
 * how each ended, and apart from it the note a signal carried, which a process wrote and nothing
 * reads links or marks in. A session whose client was closed hears of none, so the item says it to
 * whoever takes it next: the card each outcome (`InspectorHindrances`), a tile and a list row of
 * ready work the newest one, without its note.
 */
import { useI18n } from 'vue-i18n'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'

type Subject = Pick<WorkItemBrief, 'watch_outcomes'>

export function useOutcomeWords() {
  const { t } = useI18n()
  const composed = useComposedText()

  /** Each outcome with its watch's id, oldest first; one the store kept no key of as recorded. */
  const all = (item: Subject) =>
    (item.watch_outcomes ?? []).map((watch) => {
      const outcome = watch.outcome_message
        ? composed.outcome(watch.outcome_message)
        : (watch.outcome ?? '')
      return {
        id: watch.watch_id,
        words: t('workItem.watches.came', { outcome }),
        note: watch.note ?? '',
      }
    })
  /** The newest outcome alone; empty for an item with none. */
  const newest = (item: Subject) => all(item).at(-1)?.words ?? ''
  return { all, newest }
}
