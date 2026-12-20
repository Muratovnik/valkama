import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { agoWords, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

/** What the timing line prints now, shared by the rendered line and list find. */
export function useWorkTimingWords() {
  const { t } = useI18n()
  const now = useMinuteClock()
  const words = computed(() => spanWordsOf(t))
  return (timing: NonNullable<WorkItemBrief['timing']>) => {
    const age = agoWords(Date.parse(timing.last_activity_at), now.value, words.value)
    return {
      age,
      state: timing.state_since
        ? t('workTiming.state', {
            duration: spanWords(now.value - Date.parse(timing.state_since), words.value),
          })
        : '',
      activity: t('workTiming.activity', { age }),
    }
  }
}
