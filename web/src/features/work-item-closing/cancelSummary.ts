import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ClosingSummary } from '@/shared/api/planningClosingApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

/**
 * The summary a cancel from a card closes the item with, as the server's own cancel of the work
 * under a goal writes one: what it did stays where it says something, nothing comes next, and
 * the reason given is its `why`. A close needs a summary, so a cancel without one would be
 * refused for lacking it.
 */
export function useCancelSummary(item: () => WorkItem, reason: () => string) {
  const { t } = useI18n()
  return computed<ClosingSummary>(() => {
    const why = reason().trim()
    return {
      done: item().summary?.done.trim() || t('workItem.closeActions.report.cancelled'),
      next: t('workItem.closeActions.report.stopped'),
      ...(why ? { why } : {}),
    }
  })
}
