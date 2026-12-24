import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { waitOf } from '@/entities/work-item/utils/taskWork.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

/** The blockers a line names before it counts the rest. */
const NAMED = 2

/**
 * Why a task at work stands with nobody on it, in the words every surface says it: a tile, a
 * list row, a node of the graph and the hover card. Empty for any other item.
 */
export function useWaitWords() {
  const { t } = useI18n()
  const now = useMinuteClock()
  const spans = computed(() => spanWordsOf(t))

  return (item: Pick<WorkItemBrief, 'waits_for' | 'work'>): string => {
    const wait = waitOf(item)
    if (!wait) return ''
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
