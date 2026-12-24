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
    const at = Date.parse(timing.last_activity_at)
    const age = agoWords(at, now.value, words.value)
    const span = spanWords(now.value - at, words.value)
    return {
      age,
      // The same words with one place to break, after the span: a line short of room drops
      // «ago» whole and keeps the time.
      breakable:
        age === words.value.justNow
          ? age.replaceAll(' ', '\u{A0}')
          : age.replace(`${span}\u{A0}`, `${span} `),
      state: timing.state_since
        ? t('workTiming.state', {
            duration: spanWords(now.value - Date.parse(timing.state_since), words.value),
          })
        : '',
      activity: timing.last_activity_of
        ? t('workTiming.activityOf', { reference: timing.last_activity_of, age })
        : t('workTiming.activity', { age }),
    }
  }
}
