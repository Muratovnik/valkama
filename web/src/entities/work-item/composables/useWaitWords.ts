import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { waitOf } from '@/entities/work-item/utils/taskWork.ts'
import { withheldReason } from '@/entities/work-item/utils/withheld.ts'
import type { HeldBackSubject } from '@/entities/work-item/utils/withheld.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

/** The blockers a line names before it counts the rest. */
const NAMED = 2

/**
 * Why a task at work stands with nobody on it, in the words every surface says it: a tile, a
 * list row, a node of the graph and the hover card. A ready task the queue keeps for a condition
 * of its own says that condition in the same words. Empty for any other item.
 */
export function useWaitWords() {
  const { t } = useI18n()
  const composed = useComposedText()
  const now = useMinuteClock()
  const spans = computed(() => spanWordsOf(t))

  /** The first condition the task waits for itself, with how many more there are. */
  function condition(awaited: WorkItemBrief['awaited'] = []): string {
    const [first] = awaited
    if (!first) return t('workItem.work.waits.watchUnnamed')
    const said = { condition: composed.watch(first.condition_message) }
    const more = awaited.length - 1
    return more > 0
      ? t('workItem.work.waits.watchMore', { ...said, count: more })
      : t('workItem.work.waits.watch', said)
  }

  return (
    item: HeldBackSubject & Pick<WorkItemBrief, 'awaited' | 'waits_for' | 'work'>,
  ): string => {
    const wait = waitOf(item) ?? (withheldReason(item) === 'watch' ? 'watch' : null)
    if (!wait) return ''
    if (wait === 'watch') return condition(item.awaited)
    if (wait === 'unmerged') {
      const count = item.work?.commits ?? 1
      return t('workItem.work.waits.unmerged', { count }, count)
    }
    if (wait === 'blocked') {
      const items = item.waits_for.slice(0, NAMED).join(', ')
      const more = item.waits_for.length - NAMED
      if (!items) return t('workItem.work.waits.blockedUnnamed')
      return more > 0
        ? t('workItem.work.waits.blockedMore', { items, count: more })
        : t('workItem.work.waits.blocked', { items })
    }
    if (wait === 'idle') {
      const since = item.work?.last_work_at ?? item.work?.taken_at
      return since
        ? t('workItem.work.waits.idle', {
            time: spanWords(now.value - Date.parse(since), spans.value),
          })
        : t('workItem.work.nobody')
    }
    return t(`workItem.work.waits.${wait}`)
  }
}
